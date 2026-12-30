import { useCallback, useEffect, useRef, useState } from "react";
import { MENU, fmtEUR, devueltoDe } from "../menu";
import { LOCALES, LOCALES_WEB, admitePedidosWeb } from "../locales";
import LtbMark from "../LtbMark";
import LoginBox from "../LoginBox";
import { getSesion, logout, authFetch } from "../authClient";
import { imprimirTicket } from "./ticket";
import Icono from "../Iconos";
import "./cocina.css";

// ─────────────────────────────────────────────────────────────────────────────
// /cocina — panel para el local. Abre esta página en el móvil/tablet del
// local (Chrome), inicia sesión con tu cuenta de empleado y déjala abierta:
// suena una alarma con cada pedido nuevo y desde aquí se acepta, se marca
// lista y se imprime el ticket (diálogo de impresión → térmica vía RawBT).
// Las cuentas se crean desde /admin (pestaña Equipo).
// ─────────────────────────────────────────────────────────────────────────────

const LS_LOCAL = "ltb_panel_local";
const LS_SILENCIO = "ltb_panel_silencio"; // "1" = alarma silenciada a mano
const POLL_MS = 2000;

// Colores de cada estado en los tickets (RGB para poder usar opacidades).
const TONO = {
  nuevo: "255 90 70",
  cocina: "255 176 46",
  tarde: "255 90 70",
  lista: "120 220 130",
  programado: "180 165 255",
  cerrado: "120 112 104",
};

// "ahora" / "3 min" / "1 h 05" — edad del pedido, clave en cocina.
function haceCuanto(iso) {
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "ahora";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;
}

// Minutos que se ofrecen al aceptar. A domicilio la hora que ve el cliente es
// la de llegada, no la de "listo": incluye el viaje.
const minutosDe = (o) => (o.entrega === "domicilio" ? [30, 60, 90] : [15, 25, 40]);

// Ventana sobre el panel. Se cierra pulsando fuera o con Escape.
function Ventana({ titulo, onCerrar, children }) {
  useEffect(() => {
    const tecla = (e) => { if (e.key === "Escape") onCerrar(); };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [onCerrar]);

  return (
    <div onClick={onCerrar} className="coc-fondo">
      <div role="dialog" aria-modal="true" aria-label={titulo} onClick={(e) => e.stopPropagation()} className="coc-ventana">
        <h2>{titulo}</h2>
        {children}
      </div>
    </div>
  );
}

// Botón de la barra de arriba: icono con su nombre debajo.
const BotonBarra = ({ icono, children, clase = "", ...resto }) => (
  <button className={`coc-barra-btn ${clase}`} {...resto}><Icono n={icono} size={21} /><span>{children}</span></button>
);

// Hora legible de un instante ISO (Madrid).
const horaMadrid = (iso) => new Date(iso).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });

// Día de trabajo de un instante, de 5:00 a 5:00 (Madrid): así el total no se pone
// a cero a medianoche, con los últimos repartos todavía en la calle.
const diaDe = (fecha) =>
  new Date(new Date(fecha).getTime() - 5 * 3600000).toLocaleDateString("es-ES", { timeZone: "Europe/Madrid" });

export default function CocinaPage() {
  const [sesion, setSesion] = useState(getSesion);
  const [local, setLocal] = useState(() => {
    const asignado = getSesion()?.user?.local;
    return LOCALES[asignado] ? asignado : localStorage.getItem(LS_LOCAL) || "";
  });
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState(null);
  // Alarma activada por defecto: solo queda en silencio si alguien la apagó a
  // mano en esta tablet (y se recuerda al recargar).
  const [muted, setMuted] = useState(() => {
    try { return localStorage.getItem(LS_SILENCIO) === "1"; } catch { return false; }
  });
  const [sonidoBloqueado, setSonidoBloqueado] = useState(false); // ¿el navegador no deja sonar todavía?
  const [filtro, setFiltro] = useState("todos"); // qué tickets se ven
  const [ahora, setAhora] = useState(() => Date.now()); // reloj para cronómetros y hora
  const [vista, setVista] = useState("pedidos"); // "pedidos" | "carta"
  const [refundParcial, setRefundParcial] = useState(false); // ¿existe la columna acumuladora?
  const [pantallaOn, setPantallaOn] = useState(false); // ¿wake lock activo?
  const [pausa, setPausa] = useState(null); // { pausado, motivo, desde } de este local
  const [cerrando, setCerrando] = useState(false); // ¿modal de cierre abierto?
  const [guardandoPausa, setGuardandoPausa] = useState(false);
  const audioCtx = useRef(null);

  // Ajustes: si el local está cerrado a mano y si hay devolución parcial.
  // Se refresca cada 20 s para reflejar los cambios hechos desde /admin.
  // Sin caché: la respuesta pública lleva stale-while-revalidate y el panel no
  // puede enseñar "abierto" cuando el local está cerrado.
  const cargarAjustes = useCallback(async () => {
    try {
      const d = await fetch("/api/ajustes", { cache: "no-store" }).then((r) => r.json());
      setRefundParcial(!!d.refundParcial);
      if (local) setPausa(d.ajustes?.[local] || { pausado: false, motivo: "" });
    } catch { /* sin conexión: se reintenta en el siguiente ciclo */ }
  }, [local]);

  useEffect(() => {
    cargarAjustes();
    const iv = setInterval(cargarAjustes, 20000);
    return () => clearInterval(iv);
  }, [cargarAjustes]);

  // Un local sin pedidos web (Teatinos) no tiene nada que hacer en cocina.
  const L = admitePedidosWeb(local) ? LOCALES[local] : null;
  const salir = useCallback(() => { logout(); setSesion(null); setOrders([]); }, []);

  // Alarma — tres tonos; se repite mientras haya pedidos "nuevo" sin atender.
  const beep = useCallback(() => {
    try {
      if (!audioCtx.current) audioCtx.current = new (window.AudioContext || window.webkitAudioContext)();
      const ctx = audioCtx.current;
      if (ctx.state === "suspended") ctx.resume();
      [0, 0.22, 0.44].forEach((t, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "square";
        o.frequency.value = i === 2 ? 1320 : 880;
        g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.28, ctx.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.18);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + t);
        o.stop(ctx.currentTime + t + 0.2);
      });
    } catch { /* sin audio */ }
  }, []);

  // Chrome no deja sonar nada hasta que alguien toca la página. Si la tablet
  // recarga sola, la alarma se quedaría muda sin avisar: aquí se desbloquea con
  // el primer toque en cualquier parte, y mientras tanto se avisa en pantalla.
  useEffect(() => {
    if (!sesion || !L) return;
    let ctx;
    try {
      if (!audioCtx.current) audioCtx.current = new (window.AudioContext || window.webkitAudioContext)();
      ctx = audioCtx.current;
    } catch { return; }
    const revisar = () => setSonidoBloqueado(ctx.state !== "running");
    const desbloquear = () => { if (ctx.state !== "running") ctx.resume().then(revisar).catch(() => {}); };
    revisar();
    ctx.addEventListener?.("statechange", revisar);
    const eventos = ["pointerdown", "touchstart", "keydown"];
    eventos.forEach((ev) => document.addEventListener(ev, desbloquear, { passive: true }));
    return () => {
      ctx.removeEventListener?.("statechange", revisar);
      eventos.forEach((ev) => document.removeEventListener(ev, desbloquear));
    };
  }, [sesion, L]);

  const cambiarSilencio = () => {
    setMuted((m) => {
      const nuevo = !m;
      try { localStorage.setItem(LS_SILENCIO, nuevo ? "1" : "0"); } catch { /* modo privado */ }
      return nuevo;
    });
    beep();
  };

  // Reloj: mantiene vivos los cronómetros de los tickets aunque no llegue nada.
  useEffect(() => {
    const iv = setInterval(() => setAhora(Date.now()), 10000);
    return () => clearInterval(iv);
  }, []);

  // ── Respuesta inmediata al tocar un botón ──────────────────────────────────
  // El cambio se pinta al instante (optimista) y se guarda en `pendientes`
  // hasta que el servidor lo confirma. Una consulta que salió ANTES de esa
  // confirmación trae el estado viejo y haría saltar la tarjeta hacia atrás:
  // por eso se descarta (`marcaMutacion`).
  const pendientes = useRef(new Map()); // id → cambios aún sin confirmar
  const marcaMutacion = useRef(0);

  // Avisos de las acciones (no se pudo aceptar, devolver, cerrar…). Van aparte
  // del error de conexión de la cabecera, que el siguiente sondeo borra: estos
  // se quedan a la vista unos segundos o hasta que se tocan.
  const [aviso, setAviso] = useState(null);
  const avisar = useCallback((texto) => setAviso({ texto, id: Date.now() }), []);
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 9000);
    return () => clearTimeout(t);
  }, [aviso]);

  const conPendientes = (lista) =>
    lista.map((o) => (pendientes.current.has(o.id) ? { ...o, ...pendientes.current.get(o.id), _guardando: true } : o));

  const cargar = useCallback(async () => {
    if (!sesion || !L) return;
    const inicio = Date.now();
    try {
      const res = await authFetch(`/api/orders?panel=1&local=${encodeURIComponent(local)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
      if (inicio < marcaMutacion.current) return; // respuesta anterior a un cambio: vieja
      setOrders(conPendientes(data.orders || []));
      setError(null);
      setAhora(Date.now());
      localStorage.setItem(LS_LOCAL, local);
    } catch (e) {
      setError(e.message);
      if (e.sesionCaducada) salir();
    }
  }, [sesion, local, L, salir]);

  // Sondeo continuo, de una en una: la siguiente consulta no sale hasta que
  // vuelve la anterior (con WiFi lenta se solapaban y llegaban desordenadas).
  // Al volver a la pestaña (tablet que se despierta) se consulta al momento.
  useEffect(() => {
    if (!sesion || !L) return;
    let vivo = true;
    let t;
    const ciclo = async () => {
      await cargar();
      if (vivo) t = setTimeout(ciclo, POLL_MS);
    };
    ciclo();
    const alVolver = () => { if (document.visibilityState === "visible") cargar(); };
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      vivo = false;
      clearTimeout(t);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [sesion, L, cargar]);

  // Mantener la PANTALLA ENCENDIDA mientras el panel está abierto (Screen Wake
  // Lock API — estándar web, sin necesidad de crear una APK). El sistema la
  // libera al minimizar o bloquear, así que se vuelve a pedir al reaparecer.
  // Requiere HTTPS; en producción (laterracitaburger.com) funciona.
  useEffect(() => {
    if (!sesion || !L || !("wakeLock" in navigator)) return;
    let lock = null;
    let vivo = true;
    const pedir = async () => {
      try {
        lock = await navigator.wakeLock.request("screen");
        setPantallaOn(true);
        lock.addEventListener("release", () => { setPantallaOn(false); lock = null; });
      } catch { setPantallaOn(false); } // p. ej. batería baja o ahorro de energía
    };
    const onVisible = () => { if (document.visibilityState === "visible" && vivo && !lock) pedir(); };
    pedir();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      vivo = false;
      document.removeEventListener("visibilitychange", onVisible);
      if (lock) lock.release().catch(() => {});
    };
  }, [sesion, L]);

  // Un pedido programado con más de 30 min por delante no es "para ya": va a la
  // columna Programados y no dispara alarma. Cuando faltan ≤30 min, pasa solo a
  // Nuevos (el sondeo de 2 s recalcula esto sin necesidad de cron).
  const esProgramadoLejano = (o) => o.programado_para && new Date(o.programado_para).getTime() - Date.now() > 30 * 60000;

  // Repetir alarma mientras haya pedidos nuevos "para ya".
  const hayNuevos = orders.some((o) => o.status === "nuevo" && !esProgramadoLejano(o));
  useEffect(() => {
    if (!hayNuevos || muted) return;
    beep();
    const iv = setInterval(beep, 6000);
    return () => clearInterval(iv);
  }, [hayNuevos, muted, beep]);

  useEffect(() => { document.title = hayNuevos ? "🔴 PEDIDO NUEVO — Cocina LTB" : "Cocina — La Terracita"; }, [hayNuevos]);

  const patch = async (id, status, ready_minutes) => {
    if (pendientes.current.has(id)) return; // ya hay un cambio en vuelo: evita el doble toque
    // 1) Al instante: la tarjeta cambia de estado sin esperar al servidor.
    const optimista = { status };
    if (status === "aceptado") optimista.ready_at = new Date(Date.now() + (ready_minutes || 25) * 60000).toISOString();
    pendientes.current.set(id, optimista);
    setOrders((prev) => conPendientes(prev));
    try {
      const res = await authFetch("/api/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status, ready_minutes }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
      // 2) Confirmado: manda lo que dice el servidor.
      pendientes.current.delete(id);
      marcaMutacion.current = Date.now();
      setOrders((prev) => prev.map((o) => (o.id === id ? data.order : o)));
      if (status === "aceptado") imprimirTicket(data.order, L.name); // ticket automático
      cargar();
    } catch (e) {
      // 3) Falló: se deshace el cambio, se vuelve a pedir el estado real y se
      //    avisa en grande (un aviso de la cabecera lo borraría el sondeo).
      pendientes.current.delete(id);
      marcaMutacion.current = Date.now();
      cargar();
      avisar(e.message);
      if (e.sesionCaducada) salir();
    }
  };

  // Menú "⋯" de cada tarjeta: cancelar (con reembolso automático si estaba
  // pagado) y devolución manual del cobro sin tocar el estado del pedido.
  const cancelarPedido = (o) => {
    const pagado = ["pagado", "reembolso_parcial"].includes(o.pago_estado);
    const conReembolso = pagado ? "\n\nEstá pagado online: se le devolverá el importe pendiente automáticamente." : "";
    if (window.confirm(`¿Cancelar el pedido ${o.code} de ${o.nombre}?${conReembolso}`)) {
      patch(o.id, "rechazado");
    }
  };

  // Devolución. Con la columna acumuladora → modal (total o por productos);
  // sin ella (SQL sin ejecutar) → devolución total con confirmación simple.
  const [devolucion, setDevolucion] = useState(null);
  const abrirDevolucion = (o) => {
    if (refundParcial) { setDevolucion(o); return; }
    const queda = o.total_cents - (o.reembolsado_cents || 0);
    if (!window.confirm(`¿Devolver ${fmtEUR(queda)} a ${o.nombre} (pedido ${o.code})?`)) return;
    hacerDevolucion(o, queda).catch((e) => { avisar(e.message); if (e.sesionCaducada) salir(); });
  };
  const hacerDevolucion = async (o, importe_cents) => {
    const res = await authFetch("/api/orders", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: o.id, accion: "reembolsar", importe_cents }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    marcaMutacion.current = Date.now();
    setOrders((prev) => prev.map((x) => (x.id === o.id ? data.order : x)));
    return data.order;
  };

  // Cerrar / reabrir el local a mano (freidora rota, saturación, imprevistos).
  // Mientras está cerrado, la web no acepta ningún pedido de este local —ni
  // programado— y el cliente ve el motivo junto al teléfono.
  const cambiarPausa = async (pausado, motivo = "") => {
    setGuardandoPausa(true);
    try {
      const res = await authFetch("/api/ajustes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ local, pausado, motivo }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
      setPausa(data.ajustes?.[local] || { pausado, motivo, desde: new Date().toISOString() });
      setCerrando(false);
    } catch (e) {
      avisar(e.message);
      if (e.sesionCaducada) salir();
    } finally {
      setGuardandoPausa(false);
    }
  };

  // ── Puerta de entrada: inicio de sesión y elección de local ────────────────
  if (!sesion) {
    return (
      <LoginBox
        titulo="Panel de cocina"
        subtitulo="Inicia sesión con tu cuenta de empleado."
        onOk={(s) => {
          setSesion(s);
          if (LOCALES[s.user?.local]) setLocal(s.user.local);
        }}
      />
    );
  }

  if (sesion.user?.rol === "gerencia") {
    return (
      <div className="coc coc-puerta">
        <div>
          <LtbMark size={30} style={{ color: "#f6f1e9" }} />
          <h1>Tu cuenta es de gerencia.</h1>
          <p>El panel de cocina es para el equipo del local. Las ventas, el historial y el banco los tienes en administración.</p>
          <a href="/admin" className="coc-btn coc-btn--acc">Ir a administración</a>
          <button onClick={salir} className="coc-btn">Salir</button>
        </div>
      </div>
    );
  }

  if (!L) {
    return (
      <div className="coc coc-puerta">
        <div>
          <LtbMark size={30} style={{ color: "#f6f1e9" }} />
          <h1>Hola, {sesion.user?.nombre?.split(" ")[0]}</h1>
          <p>¿En qué local estás hoy?</p>
          {LOCALES_WEB.map((o) => (
            <button key={o.id} onClick={() => setLocal(o.id)} className="coc-btn coc-btn--acc">{o.name}</button>
          ))}
          <button onClick={salir} className="coc-btn">Cerrar sesión</button>
        </div>
      </div>
    );
  }

  // ── Panel ──────────────────────────────────────────────────────────────────
  const cerradoManual = !!pausa?.pausado;
  const porHora = (campo) => (a, b) => ((a[campo] || a.created_at) < (b[campo] || b.created_at) ? -1 : 1);
  const programados = orders.filter((o) => o.status === "nuevo" && esProgramadoLejano(o)).sort(porHora("programado_para"));
  const nuevos = orders.filter((o) => o.status === "nuevo" && !esProgramadoLejano(o)).sort(porHora("created_at"));
  // En cocina va primero lo que antes tiene que estar listo.
  const enCocina = orders.filter((o) => o.status === "aceptado").sort(porHora("ready_at"));
  const listas = orders.filter((o) => o.status === "lista").sort(porHora("created_at"));
  const reparteAlgo = Boolean(L?.delivery?.activo) || listas.some(esDomicilio);
  const cerrados = orders.filter((o) => ["entregado", "rechazado", "no_recogido"].includes(o.status));
  // Cada pedido cuenta el día en que se hizo, igual que en /admin. Uno de anoche
  // que se cierra hoy va con los de ayer.
  const cerradosHoy = cerrados.filter((o) => diaDe(o.created_at) === diaDe(ahora));
  const cerradosAyer = cerrados.filter((o) => diaDe(o.created_at) === diaDe(ahora - 24 * 3600000));

  // Filtros de la barra. "Todos" enseña lo activo por orden de urgencia:
  // nuevos → en cocina → listas → programados.
  const GRUPOS = [
    { id: "nuevo", label: "Nuevos", tono: TONO.nuevo, lista: nuevos },
    { id: "cocina", label: "En cocina", tono: TONO.cocina, lista: enCocina },
    { id: "lista", label: reparteAlgo ? "Listas/Reparto" : "Listas", tono: TONO.lista, lista: listas },
    { id: "programado", label: "Programados", tono: TONO.programado, lista: programados },
  ];
  const activos = [...nuevos, ...enCocina, ...listas, ...programados];
  const visibles = filtro === "todos" ? activos : GRUPOS.find((g) => g.id === filtro)?.lista || activos;
  const estadoDe = (o) =>
    o.status === "nuevo" ? (esProgramadoLejano(o) ? "programado" : "nuevo")
      : o.status === "aceptado" ? "cocina"
      : o.status === "lista" ? "lista"
      : "cerrado";

  // Botón principal de cada ticket según su estado.
  const accionesDe = (o) => {
    const e = estadoDe(o);
    if (e === "nuevo" || e === "programado") {
      return (
        <>
          <div className="coc-tiempos">
            {minutosDe(o).map((m) => (
              <button key={m} onClick={() => patch(o.id, "aceptado", m)} aria-label={`Aceptar en ${m} minutos`} className="coc-accion"><Icono n="hecho" size={20} />{m}′</button>
            ))}
          </div>
          <button onClick={() => window.confirm(`¿Rechazar el pedido ${o.code} de ${o.nombre}?`) && patch(o.id, "rechazado")} className="coc-accion-2">Rechazar</button>
        </>
      );
    }
    if (e === "cocina") {
      return (
        <button onClick={() => patch(o.id, "lista")} className="coc-accion coc-accion--lista">
          <Icono n={esDomicilio(o) ? "moto" : "hecho"} size={22} />{esDomicilio(o) ? "Sale a reparto" : "Lista para recoger"}
        </button>
      );
    }
    if (e === "lista") {
      return (
        <div className="coc-entrega">
          <button onClick={() => patch(o.id, "entregado")} className="coc-accion coc-accion--lista"><Icono n="hecho" size={22} />Entregada</button>
          <button
            onClick={() => window.confirm(`¿Marcar el pedido ${o.code} de ${o.nombre} como NO ${esDomicilio(o) ? "entregado" : "recogido"}?\n\nCon 1 aviso la web pedirá confirmar sus próximos pedidos; con 2, su teléfono queda bloqueado para pedir online.`) && patch(o.id, "no_recogido")}
            className="coc-accion-2"
          >
            {esDomicilio(o) ? "Nadie abrió" : "Nadie vino"}
          </button>
        </div>
      );
    }
    return null;
  };

  const ticketsCerrados = (lista) => (
    <div className="coc-tickets">
      {lista.map((o) => (
        <Ticket key={o.id} o={o} estado="cerrado" ahora={ahora} onPrint={() => imprimirTicket(o, L.name)} onReembolsar={abrirDevolucion} />
      ))}
    </div>
  );

  return (
    <div className="coc" style={{ "--local": L.rgb }}>
      <header className={`coc-cab ${hayNuevos ? "coc-cab--nuevos" : ""}`}>
        {/* Marca y local */}
        <div className="coc-marca">
          <LtbMark size={22} style={{ color: "#f6f1e9" }} />
          <div>
            <h1>Cocina · <span>{L.name.split(" ")[0]}</span></h1>
            <p className={error ? "coc-sin-conexion" : ""}>
              {error ? "Sin conexión" : `En directo · ${sesion.user?.nombre}${pantallaOn ? " · pantalla fija" : ""}`}
            </p>
          </div>
        </div>

        {/* Filtros por estado */}
        {vista === "pedidos" && (
          <nav aria-label="Filtrar pedidos" className="coc-filtros">
            <Filtro activo={filtro === "todos"} onClick={() => setFiltro("todos")} n={activos.length} tono="246 241 233">Todos</Filtro>
            {GRUPOS.filter((g) => g.id !== "programado" || g.lista.length > 0).map((g) => (
              <Filtro
                key={g.id}
                activo={filtro === g.id}
                onClick={() => setFiltro(filtro === g.id ? "todos" : g.id)}
                n={g.lista.length}
                tono={g.tono}
                pulso={g.id === "nuevo" && g.lista.length > 0}
              >
                {g.label}
              </Filtro>
            ))}
          </nav>
        )}

        {/* Controles */}
        <div className="coc-controles">
          <button
            onClick={() => (cerradoManual ? cambiarPausa(false) : setCerrando(true))}
            disabled={guardandoPausa || pausa === null}
            title={cerradoManual ? "Volver a aceptar pedidos online" : "Dejar de aceptar pedidos online"}
            className={`coc-abierto ${cerradoManual ? "coc-abierto--no" : ""}`}
          >
            {cerradoManual ? <><Icono n="pausa" />Cerrado</> : "Abierto"}
          </button>
          <BotonBarra icono={vista === "carta" ? "pedidos" : "carta"} onClick={() => setVista((v) => (v === "pedidos" ? "carta" : "pedidos"))} title={vista === "carta" ? "Volver a pedidos" : "Marcar agotados en la carta"} clase={vista === "carta" ? "coc-barra-btn--activo" : ""}>
            {vista === "carta" ? "Pedidos" : "Carta"}
          </BotonBarra>
          <a href="/admin" title="Panel de administración" className="coc-barra-btn"><Icono n="admin" size={21} /><span>Admin</span></a>
          <BotonBarra icono={muted ? "silencio" : "campana"} onClick={cambiarSilencio} aria-label={muted ? "Activar alarma" : "Silenciar alarma"} title={muted ? "Alarma silenciada — tocar para activarla" : "Alarma activada — tocar para silenciarla"} clase={muted ? "coc-barra-btn--mal" : ""}>
            {muted ? "Silencio" : "Alarma"}
          </BotonBarra>
          <span title="Hora" className="coc-hora">{horaMadrid(new Date(ahora).toISOString())}</span>
          <BotonBarra icono="salir" onClick={salir} title="Cerrar sesión">Salir</BotonBarra>
        </div>
      </header>

      {/* El navegador no deja sonar hasta que alguien toca la pantalla */}
      {!muted && sonidoBloqueado && vista === "pedidos" && (
        <button
          onClick={() => {
            const ctx = audioCtx.current;
            if (!ctx) return;
            ctx.resume().then(() => { setSonidoBloqueado(ctx.state !== "running"); beep(); }).catch(() => {});
          }}
          className="coc-sonido"
        >
          <Icono n="campana" size={24} />Toca aquí para activar el sonido de los pedidos
        </button>
      )}

      {/* Mientras está cerrado, que no se olvide de reabrir */}
      {cerradoManual && (
        <div className="coc-pausado">
          <Icono n="pausa" size={26} />
          <div>
            <strong>Pedidos online cerrados</strong>
            <span>
              {pausa?.motivo ? `${pausa.motivo} · ` : ""}
              {pausa?.desde ? `desde las ${horaMadrid(pausa.desde)}` : "la web no acepta pedidos de este local"}
            </span>
          </div>
          <button onClick={() => cambiarPausa(false)} disabled={guardandoPausa} className="coc-btn coc-btn--bien">
            {guardandoPausa ? "…" : <><Icono n="abrir" />Reabrir</>}
          </button>
        </div>
      )}

      {cerrando && <ModalCierre onCerrar={(motivo) => cambiarPausa(true, motivo)} onCancelar={() => setCerrando(false)} guardando={guardandoPausa} />}

      {vista === "carta" ? (
        <GestionCarta local={local} />
      ) : (
        <main className="coc-main">
          {visibles.length === 0 ? (
            <div className={`coc-vacio ${error ? "coc-vacio--error" : ""}`}>
              <Icono n={error ? "aviso" : "hecho"} size={56} />
              {/* Sin conexión no se sabe si hay pedidos: no se puede decir «al día» */}
              <h2>{error ? "No se pueden cargar los pedidos" : filtro === "todos" ? "Todo al día" : `Nada en «${GRUPOS.find((g) => g.id === filtro)?.label}»`}</h2>
              <p>{error ? "Se vuelve a intentar solo cada pocos segundos." : filtro === "todos" ? "Los pedidos nuevos aparecerán aquí con alarma." : "Toca «Todos» para ver el resto."}</p>
            </div>
          ) : (
            <div className="coc-tickets">
              {visibles.map((o) => (
                <Ticket key={o.id} o={o} estado={estadoDe(o)} ahora={ahora} onPrint={() => imprimirTicket(o, L.name)} onCancelar={cancelarPedido} onReembolsar={abrirDevolucion}>
                  {accionesDe(o)}
                </Ticket>
              ))}
            </div>
          )}

          {/* Sin haber cargado nunca los pedidos no se puede decir que el total es 0 */}
          {(!error || orders.length > 0) && (
            <section className="coc-cerrados">
              <TotalDia titulo="Total del día" pedidos={cerradosHoy} />
              <details>
                <summary>Cerrados hoy ({cerradosHoy.length})</summary>
                {ticketsCerrados(cerradosHoy)}
              </details>
              {cerradosAyer.length > 0 && (
                <details>
                  <summary>Cerrados ayer ({cerradosAyer.length}) · {fmtEUR(sumaDe(cerradosAyer).total)}</summary>
                  <TotalDia titulo="Total de ayer" pedidos={cerradosAyer} />
                  {ticketsCerrados(cerradosAyer)}
                </details>
              )}
            </section>
          )}
        </main>
      )}

      {devolucion && (
        <DevolucionModal
          o={devolucion}
          onClose={() => setDevolucion(null)}
          onConfirm={hacerDevolucion}
        />
      )}

      {/* Mensajes flotantes: no mueven los tickets, para que nadie toque un
          botón que no era. El de conexión se va solo al volver la red; el de
          una acción que no se pudo hacer se queda a la vista hasta tocarlo. */}
      <div className="coc-mensajes">
        {error && <div role="status" className="coc-mensaje coc-mensaje--red"><Icono n="aviso" size={20} />{error}</div>}
        {aviso && (
          <button key={aviso.id} role="alert" onClick={() => setAviso(null)} className="coc-mensaje">
            <Icono n="aviso" size={22} /><span>{aviso.texto}</span><Icono n="cerrar" />
          </button>
        )}
      </div>
    </div>
  );
}

// A domicilio el pedido no espera en el mostrador: sale a reparto. El estado
// interno es el mismo ("lista"), lo que cambia es cómo se llama en el panel.
const esDomicilio = (o) => o.entrega === "domicilio";

const ETIQUETA_CERRADO = { entregado: "Entregado", rechazado: "Rechazado", no_recogido: "No recogido" };

// Cuánto falta para la hora de listo, o cuánto se ha pasado.
function cuentaAtras(readyIso, ahora) {
  const min = Math.round((new Date(readyIso).getTime() - ahora) / 60000);
  if (min > 0) return { texto: `faltan ${min}′`, tarde: false };
  if (min === 0) return { texto: "¡ya!", tarde: false };
  return { texto: `+${-min}′ tarde`, tarde: true };
}

// Lo entregado y lo cobrado por ello, ya sin devoluciones (la misma cuenta que
// «Ingresos netos» en /admin).
function sumaDe(pedidos) {
  const entregados = pedidos.filter((o) => o.status === "entregado");
  const devuelto = entregados.reduce((s, o) => s + devueltoDe(o), 0);
  const total = entregados.reduce((s, o) => s + o.total_cents, 0) - devuelto;
  return { entregados: entregados.length, devuelto, total };
}

function TotalDia({ titulo, pedidos }) {
  const { entregados, devuelto, total } = sumaDe(pedidos);
  const rechazados = pedidos.filter((o) => o.status === "rechazado").length;
  const sinRecoger = pedidos.filter((o) => o.status === "no_recogido").length;
  const aparte = [
    rechazados > 0 && `${rechazados} rechazado${rechazados === 1 ? "" : "s"}`,
    sinRecoger > 0 && `${sinRecoger} sin recoger`,
  ].filter(Boolean).join(" · ");
  return (
    <dl className="coc-total">
      <div>
        <dt>Pedidos entregados</dt>
        <dd>{entregados}</dd>
        {aparte && <dd>aparte, {aparte}</dd>}
      </div>
      <div>
        <dt>{titulo}</dt>
        <dd>{fmtEUR(total)}</dd>
        {devuelto > 0 && <dd>ya descontados {fmtEUR(devuelto)} devueltos</dd>}
      </div>
    </dl>
  );
}

// Filtro de la barra superior, con su contador.
function Filtro({ activo, onClick, n, tono, pulso, children }) {
  return (
    <button onClick={onClick} aria-pressed={activo} className={`coc-filtro ${pulso ? "coc-filtro--pulso" : ""}`} style={{ "--tono": tono }}>
      {children}<b>{n}</b>
    </button>
  );
}

// Un producto del ticket, con la misma jerarquía que el impreso: cantidad,
// nombre en grande y cada cambio en su línea.
function Producto({ it }) {
  // El pan sin gluten es una alergia: va en una etiqueta llena para que no se pase.
  const sinGluten = /sin gluten/i.test(it.pan || "");
  return (
    <li className="coc-producto">
      <span className="coc-cantidad">{it.qty}</span>
      <div>
        <h3>{it.name}{it.variant ? <span> {it.variant}</span> : null}</h3>
        {it.pan && (sinGluten ? <p className="coc-alergia" title={it.pan}><Icono n="aviso" size={18} />Pan sin gluten</p> : <p>Pan: {it.pan}</p>)}
        {it.upgrade && <p>+ {it.upgrade}</p>}
        {(it.extras || []).map((x) => <p key={x}>+ {x}</p>)}
        {it.nota && <p className="coc-nota"><b>Nota:</b> {it.nota}</p>}
      </div>
    </li>
  );
}

// Ticket de cocina: cabecera de color con el estado y el cronómetro, lo que hay
// que preparar en grande, y la acción principal siempre abajo.
function Ticket({ o, estado, ahora, onPrint, onCancelar, onReembolsar, children }) {
  const [menu, setMenu] = useState(false);
  const cuenta = estado === "cocina" && o.ready_at ? cuentaAtras(o.ready_at, ahora) : null;
  const tono = cuenta?.tarde ? TONO.tarde : TONO[estado];
  const edad = haceCuanto(o.created_at);
  const etiqueta =
    estado === "nuevo" ? "Nuevo"
      : estado === "cocina" ? "En cocina"
      : estado === "lista" ? (esDomicilio(o) ? "En reparto" : "Lista")
      : estado === "programado" ? "Programado"
      : ETIQUETA_CERRADO[o.status] || o.status;
  const reloj =
    estado === "programado" ? `para las ${horaMadrid(o.programado_para)}`
      : cuenta ? cuenta.texto
      : estado === "cerrado" ? horaMadrid(o.created_at)
      : edad === "ahora" ? "ahora" : `hace ${edad}`;
  const cancelable = onCancelar && ["nuevo", "aceptado", "lista"].includes(o.status);
  const devolvible = onReembolsar && ["pagado", "reembolso_parcial"].includes(o.pago_estado);

  return (
    <article className={`coc-ticket coc-ticket--${estado} ${menu ? "coc-ticket--menu" : ""}`} style={{ "--tono": tono }}>
      {/* Cabecera: estado, tipo de entrega, número y cronómetro */}
      <header>
        <div>
          <span>{etiqueta}</span>
          <span className={esDomicilio(o) ? "coc-tipo coc-tipo--domicilio" : "coc-tipo"}>
            <Icono n={esDomicilio(o) ? "moto" : "bolsa"} size={18} />
            {esDomicilio(o) ? "Domicilio" : "Recoger"}
            {o.ready_at && estado !== "cerrado" ? ` · ${horaMadrid(o.ready_at)}` : ""}
          </span>
        </div>
        <div>
          <strong className="coc-codigo">#{o.code}</strong>
          <span className="coc-reloj">{reloj}</span>
        </div>
      </header>

      <div className="coc-cuerpo">
        {/* Lo que hay que saber antes de empezar */}
        {o.alerta && <div className="coc-alerta"><Icono n="aviso" size={20} />{o.alerta}</div>}
        {o.programado_para && estado !== "programado" && <div className="coc-alerta coc-alerta--hora"><Icono n="reloj" size={20} />Para las {horaMadrid(o.programado_para)}</div>}

        {/* Lo que hay que preparar */}
        <ul className="coc-productos">
          {(o.items || []).map((it, i) => <Producto key={i} it={it} />)}
        </ul>
        {o.nota && <p className="coc-nota"><b>Nota del pedido:</b> {o.nota}</p>}

        {/* Entrega, pago, cliente y herramientas (imprimir y menú ⋯) */}
        <div className="coc-datos">
          {esDomicilio(o) && o.direccion && <p><Icono n="lugar" size={18} />{o.direccion}</p>}
          <div className="coc-pago">
            {o.pago_estado === "pagado" ? <p className="coc-pagado">Pagado online — no cobrar</p>
              : o.pago_estado === "reembolso_parcial" ? <p className="coc-devuelto">Devuelto {fmtEUR(o.reembolsado_cents || 0)} de {fmtEUR(o.total_cents)}</p>
              : o.pago_estado === "reembolsado" ? <p className="coc-devuelto">Importe reembolsado al cliente</p>
              : <p>Total</p>}
            <b>{fmtEUR(o.total_cents)}</b>
          </div>
          <div className="coc-cliente">
            <span>
              <strong>{o.nombre}</strong>
              <a href={`tel:${o.telefono}`}><Icono n="telefono" size={16} />{o.telefono}</a>
            </span>
            <button onClick={onPrint} title="Imprimir ticket" aria-label="Imprimir ticket"><Icono n="imprimir" size={21} /></button>
            {(cancelable || devolvible) && (
              <span className="coc-menu">
                <button onClick={() => setMenu((m) => !m)} aria-label="Más opciones" aria-expanded={menu}><Icono n="mas" size={24} /></button>
                {menu && (
                  <>
                    {/* fondo invisible: cierra el menú al tocar fuera */}
                    <span onClick={() => setMenu(false)} className="coc-menu-fondo" />
                    <span className="coc-menu-lista">
                      {cancelable && (
                        <button onClick={() => { setMenu(false); onCancelar(o); }} className="coc-menu-mal">
                          <Icono n="cerrar" size={20} />Cancelar pedido{o.pago_estado === "pagado" ? " (devuelve el dinero)" : ""}
                        </button>
                      )}
                      {devolvible && (
                        <button onClick={() => { setMenu(false); onReembolsar(o); }}>
                          <Icono n="devolver" size={20} />Devolver dinero (total o por productos)
                        </button>
                      )}
                    </span>
                  </>
                )}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Pie: la acción principal, siempre abajo y alineada entre tickets */}
      {children && (
        <footer className={o._guardando ? "coc-guardando" : ""}>
          {children}
          {o._guardando && <span>Guardando…</span>}
        </footer>
      )}
    </article>
  );
}

// ── Gestión de la carta del local: agotados y descuentos ─────────────────────
// Lo que se marque aquí se refleja en /pedir en menos de un minuto.
function GestionCarta({ local }) {
  const [carta, setCarta] = useState(null);
  const [error, setError] = useState(null);
  const [guardando, setGuardando] = useState(null);
  const [cat, setCat] = useState(MENU[0].id);

  useEffect(() => {
    fetch("/api/ajustes")
      .then((r) => r.json())
      .then((d) => setCarta(d.carta?.[local] || {}))
      .catch(() => setCarta({}));
  }, [local]);

  const set = async (itemId, patch) => {
    setGuardando(itemId);
    setError(null);
    const actual = carta[itemId] || { agotado: false, descuento: 0 };
    try {
      const res = await authFetch("/api/carta", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ local, itemId, ...actual, ...patch }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
      setCarta(data.carta);
    } catch (e) {
      setError(e.message);
    }
    setGuardando(null);
  };

  const CATS = MENU.filter((c) => !c.soloCarta);
  const categoria = CATS.find((c) => c.id === cat) || CATS[0];

  if (carta === null) return <p className="coc-vacio">Cargando carta…</p>;

  const agotadosTotal = Object.values(carta).filter((e) => e.agotado).length;

  return (
    <main className="coc-main coc-carta">
      <div>
        <h2>Gestión de la carta</h2>
        <p>
          Marca lo que se ha agotado — los clientes lo ven al momento en la web.
          {agotadosTotal > 0 && <strong> Ahora mismo: {agotadosTotal} agotado{agotadosTotal === 1 ? "" : "s"}.</strong>}
        </p>
      </div>

      {error && <div role="alert" className="coc-alerta"><Icono n="aviso" size={20} />{error}</div>}

      <div className="coc-filtros" role="group" aria-label="Categoría">
        {CATS.map((c) => {
          const nAgotados = c.items.filter((i) => carta[i.id]?.agotado).length;
          return (
            <button key={c.id} onClick={() => setCat(c.id)} aria-pressed={c.id === cat} className="coc-filtro" style={{ "--tono": "246 241 233" }}>
              {c.label}{nAgotados > 0 && <b className="coc-n-agotados" title="Agotados">{nAgotados}</b>}
            </button>
          );
        })}
      </div>

      <div className="coc-lista">
        {categoria.items.map((item) => {
          const e = carta[item.id] || { agotado: false, descuento: 0 };
          const noVendible = item.orderable === false || item.soloLocal;
          const desde = item.orderable === false ? null : Math.min(...item.variants.map((v) => v.cents));
          return (
            <div key={item.id} className={`coc-linea ${e.agotado ? "coc-linea--agotado" : ""} ${noVendible ? "coc-linea--no" : ""}`}>
              <div>
                <strong>{item.name}</strong>
                <small>{noVendible ? (item.soloLocal ? "Solo en el local — no se pide online" : "Sin precio online") : <>desde {fmtEUR(desde)}</>}</small>
              </div>
              {!noVendible && (
                <button onClick={() => set(item.id, { agotado: !e.agotado })} disabled={guardando === item.id} className="coc-btn">
                  <Icono n={e.agotado ? "cerrar" : "hecho"} size={18} />{e.agotado ? "Agotado" : "En venta"}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </main>
  );
}

// ── Modal de devolución (total o por productos) ──────────────────────────────
// Cerrar el local a mano. El motivo lo lee el cliente en /pedir, así que se
// ofrecen los cuatro de siempre para no tener que escribir con las manos
// llenas — y un campo libre para lo demás.
const MOTIVOS = ["Vamos saturados", "Problema técnico", "Nos hemos quedado sin producto", "Cerramos por hoy"];

function ModalCierre({ onCerrar, onCancelar, guardando }) {
  const [motivo, setMotivo] = useState("");

  return (
    <Ventana titulo="Cerrar pedidos online" onCerrar={onCancelar}>
      <p>La web dejará de aceptar pedidos de este local al instante. Los que ya tienes en marcha no se tocan.</p>

      <h3>¿Por qué? (lo verá el cliente)</h3>
      <div className="coc-motivos">
        {MOTIVOS.map((m) => <button key={m} onClick={() => setMotivo(m)} aria-pressed={motivo === m} className="coc-btn">{m}</button>)}
      </div>
      <input value={motivo} onChange={(e) => setMotivo(e.target.value.slice(0, 140))} placeholder="O escríbelo tú (opcional)" aria-label="Motivo" className="coc-input" />

      <div className="coc-ventana-pie">
        <button onClick={onCancelar} className="coc-btn">Cancelar</button>
        <button onClick={() => onCerrar(motivo.trim())} disabled={guardando} className="coc-btn coc-btn--mal">
          {guardando ? "Cerrando…" : <><Icono n="pausa" />Cerrar</>}
        </button>
      </div>
    </Ventana>
  );
}

function DevolucionModal({ o, onClose, onConfirm }) {
  const [sel, setSel] = useState(() => new Set());
  const [custom, setCustom] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [err, setErr] = useState(null);
  const items = o.items || [];
  const yaDevuelto = o.reembolsado_cents || 0;
  const disponible = o.total_cents - yaDevuelto;

  const toggle = (i) => setSel((prev) => { const n = new Set(prev); n.has(i) ? n.delete(i) : n.add(i); return n; });
  const sumaSel = [...sel].reduce((s, i) => s + (items[i]?.lineCents || 0), 0);
  const customCents = custom.trim() ? Math.round(parseFloat(custom.replace(",", ".")) * 100) : 0;
  const importe = customCents > 0 ? customCents : sumaSel;
  const valido = importe > 0 && importe <= disponible;

  const confirmar = async () => {
    if (!valido) { setErr(`El importe debe estar entre 0,01 € y ${fmtEUR(disponible)}.`); return; }
    if (!window.confirm(`¿Devolver ${fmtEUR(importe)} a ${o.nombre}?`)) return;
    setEnviando(true); setErr(null);
    try {
      await onConfirm(o, importe);
      onClose();
    } catch (e) {
      setErr(e.message);
      setEnviando(false);
    }
  };

  return (
    <Ventana titulo="Devolver dinero" onCerrar={onClose}>
      <button onClick={onClose} aria-label="Cerrar" className="coc-btn coc-ventana-x"><Icono n="cerrar" size={20} /></button>
      <p>Pedido #{o.code} · {o.nombre} · pagó {fmtEUR(o.total_cents)}{yaDevuelto > 0 ? ` · ya devuelto ${fmtEUR(yaDevuelto)}` : ""}</p>

      <h3>Marca los productos a devolver</h3>
      <div className="coc-devolver">
        {items.map((it, i) => (
          <label key={i}>
            <input type="checkbox" checked={sel.has(i)} disabled={!!custom.trim()} onChange={() => toggle(i)} />
            <span>{it.qty}× {it.name}{it.variant ? ` (${it.variant})` : ""}</span>
            <strong>{fmtEUR(it.lineCents)}</strong>
          </label>
        ))}
        {o.envio_cents > 0 && <small>+ envío {fmtEUR(o.envio_cents)} (no listado — usa «otra cantidad» para incluirlo)</small>}
      </div>

      <label className="coc-campo">
        <h3>…o devuelve otra cantidad (€)</h3>
        <input value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^\d.,]/g, ""))} inputMode="decimal" placeholder="p. ej. 3,50" className="coc-input" />
      </label>

      <div className="coc-devolver-total">
        <button onClick={() => { setCustom(""); setSel(new Set()); setCustom((disponible / 100).toFixed(2)); }} className="coc-btn">Toda la cuenta ({fmtEUR(disponible)})</button>
        <strong>{fmtEUR(importe)}</strong>
      </div>

      {err && <div role="alert" className="coc-alerta"><Icono n="aviso" size={20} />{err}</div>}

      <button onClick={confirmar} disabled={!valido || enviando} className="coc-btn coc-btn--acc coc-btn--grande">
        {enviando ? "Devolviendo…" : <><Icono n="devolver" size={20} />Devolver {fmtEUR(importe)}</>}
      </button>
    </Ventana>
  );
}
