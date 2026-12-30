import { useCallback, useEffect, useMemo, useState } from "react";
import { fmtEUR, EXTRAS, PANES, UPGRADES, precioDe, fusionarCarta, enLocal, ID_EXTRA, ID_PAN, ID_UPGRADE } from "../menu";
import { LOCALES, LOCALES_WEB } from "../locales";
import LtbMark from "../LtbMark";
import LoginBox from "../LoginBox";
import { getSesion, logout, authFetch } from "../authClient";
import Icono from "../Iconos";
import "./admin.css";

// ─────────────────────────────────────────────────────────────────────────────
// /admin — panel de administración (solo rol admin).
// Resumen (ventas y actividad) · Historial (con export CSV) · Equipo (cuentas
// de empleados) · Ajustes (pausar pedidos online por local).
// ─────────────────────────────────────────────────────────────────────────────

const ESTADO_UI = {
  nuevo: { label: "Nuevo", color: "255 197 49" },
  aceptado: { label: "En cocina", color: "255 140 40" },
  lista: { label: "Lista", color: "120 220 130" },
  entregado: { label: "Entregado", color: "150 160 150" },
  rechazado: { label: "Rechazado", color: "255 100 80" },
  no_recogido: { label: "No recogido", color: "255 100 80" },
};

const DIA = 24 * 3600 * 1000;

// Un pedido a domicilio no está "listo" esperando en el local: está en
// reparto. El estado guardado es el mismo, cambia solo cómo se llama.
const estadoDe = (o) =>
  o.status === "lista" && o.entrega === "domicilio"
    ? { label: "En reparto", color: "255 140 90" }
    : ESTADO_UI[o.status] || ESTADO_UI.nuevo;

const RANGOS = [
  { id: "hoy", label: "Hoy" },
  { id: "ayer", label: "Ayer" },
  { id: "7d", label: "7 días" },
  { id: "30d", label: "30 días" },
  { id: "90d", label: "90 días" },
  { id: "365d", label: "1 año" },
  { id: "fechas", label: "Fechas" },
];

const DIAS_RANGO = { "7d": 7, "30d": 30, "90d": 90, "365d": 365 };

// yyyy-mm-dd en hora local, que es lo que entiende <input type="date">.
const isoDia = (d) => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

// `fechas` = { desde, hasta } en yyyy-mm-dd; solo lo usa el rango a medida.
function rangoFechas(id, fechas) {
  const hoy0 = new Date();
  hoy0.setHours(0, 0, 0, 0);
  if (id === "hoy") return { desde: hoy0, hasta: new Date() };
  if (id === "ayer") return { desde: new Date(hoy0 - DIA), hasta: hoy0 };
  if (id === "fechas") {
    return { desde: new Date(`${fechas.desde}T00:00:00`), hasta: new Date(`${fechas.hasta}T23:59:59.999`) };
  }
  return { desde: new Date(Date.now() - (DIAS_RANGO[id] || 7) * DIA), hasta: new Date() };
}

// Lo devuelto de un pedido. Si el reembolso fue total antes de que existiera la
// columna acumuladora, `reembolsado_cents` viene a 0: manda el estado del pago.
const devueltoDe = (o) =>
  o.pago_estado === "reembolsado" ? Math.max(o.reembolsado_cents || 0, o.total_cents) : o.reembolsado_cents || 0;

// Pedidos que pasaron por la pasarela (cobrados, aunque luego se devolvieran).
const COBRADOS = ["pagado", "reembolsado", "reembolso_parcial"];
const esOnline = (o) => COBRADOS.includes(o.pago_estado);

const horaDe = (iso) =>
  new Date(iso).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });
const fechaDe = (iso) =>
  new Date(iso).toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", timeZone: "Europe/Madrid" });

// ── Piezas de diseño ─────────────────────────────────────────────────────────
// Los estilos están en admin.css. Aquí, lo que se repite en varias pestañas.

// Selector de una sola opción (periodo, local, categoría…). En el móvil se
// desliza: al elegir una opción medio tapada, se coloca a la vista.
function Selector({ etiqueta, opciones, valor, onCambio, salta = false }) {
  return (
    <div role="group" aria-label={etiqueta} className={`adm-selector ${salta ? "adm-selector--salta" : ""}`}>
      {opciones.map((o) => (
        <button key={o.id} aria-pressed={valor === o.id} onClick={(e) => { onCambio(o.id); e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" }); }}>{o.label}</button>
      ))}
    </div>
  );
}

// Mensaje de error, de éxito o informativo.
const ICONO_AVISO = { error: "aviso", ok: "hecho", info: "info", ojo: "aviso" };
function Aviso({ tipo = "info", children }) {
  return (
    <div role={tipo === "error" ? "alert" : tipo === "ok" ? "status" : undefined} className={`adm-aviso adm-aviso--${tipo}`}>
      <Icono n={ICONO_AVISO[tipo]} size={18} />
      <div>{children}</div>
    </div>
  );
}

// Etiqueta de color. `tono` son los tres números del color: "120 220 130".
const Etiqueta = ({ tono = "200 192 182", title, children }) => (
  <span className="adm-etiqueta" title={title} style={{ "--tono": tono }}>{children}</span>
);

const NombreLocal = ({ id, corto = false }) => (
  <span className="adm-local" style={{ "--tono": LOCALES[id]?.rgb || "200 192 182" }}>
    {(corto ? LOCALES[id]?.corto : LOCALES[id]?.name) || id}
  </span>
);

// Una cifra con su título y su nota (Resumen y Cuadre).
const Cifra = ({ titulo, valor, nota, clase = "" }) => (
  <div className={`adm-cifra ${clase}`}>
    <div className="adm-cifra-titulo">{titulo}</div>
    <div className="adm-cifra-valor">{valor}</div>
    {nota && <div className="adm-cifra-nota">{nota}</div>}
  </div>
);

// Ventana sobre la página. Se cierra con su botón, pulsando fuera o con Escape.
function Ventana({ titulo, ancho = 560, onCerrar, children }) {
  useEffect(() => {
    const tecla = (e) => { if (e.key === "Escape") onCerrar(); };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [onCerrar]);

  return (
    <div onClick={onCerrar} className="adm-fondo">
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={titulo} className="adm-ventana" style={{ maxWidth: ancho }}>
        <div className="adm-ventana-cab">
          <h2>{titulo}</h2>
          <button onClick={onCerrar} aria-label="Cerrar" className="adm-btn adm-btn--icono"><Icono n="cerrar" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export default function AdminPage() {
  const [sesion, setSesion] = useState(getSesion);
  useEffect(() => { document.title = "Administración — La Terracita"; }, []);

  const salir = () => { logout(); setSesion(null); };

  if (!sesion) {
    return <LoginBox titulo="Administración" subtitulo="Acceso solo para administración." onOk={setSesion} />;
  }
  if (sesion.user?.rol !== "admin" && sesion.user?.rol !== "gerencia") {
    return (
      <div className="adm adm-sin-acceso">
        <div>
          <h1>Esta zona es solo para administración.</h1>
          <p>Tu cuenta ({sesion.user?.email}) es de empleado. Vuelve al panel de cocina, o entra con la cuenta de administración.</p>
          <div className="adm-acciones">
            <a href="/cocina" className="adm-btn">← Volver a cocina</a>
            <button onClick={salir} className="adm-btn">Entrar con otra cuenta</button>
          </div>
        </div>
      </div>
    );
  }
  return <Panel user={sesion.user} salir={salir} />;
}

function Panel({ user, salir }) {
  const [tab, setTab] = useState("resumen");
  const [rango, setRango] = useState("hoy");
  // Rango a medida (botón Fechas): arranca en el último mes.
  const [fechas, setFechas] = useState(() => ({ desde: isoDia(new Date(Date.now() - 30 * DIA)), hasta: isoDia(new Date()) }));
  const [localF, setLocalF] = useState("");
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState(null);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const { desde, hasta } = rangoFechas(rango, fechas);
      if (isNaN(desde) || isNaN(hasta) || desde > hasta) {
        setOrders([]);
        setError("Revisa las fechas: la de inicio tiene que ser anterior a la de fin.");
        return;
      }
      const params = new URLSearchParams({ historial: "1", desde: desde.toISOString(), hasta: hasta.toISOString() });
      if (localF) params.set("local", localF);
      const res = await authFetch(`/api/orders?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
      setOrders(data.orders || []);
    } catch (e) {
      setError(e.message);
      setOrders([]);
      if (e.sesionCaducada) salir();
    }
  }, [rango, fechas, localF, salir]);

  useEffect(() => { setOrders(null); cargar(); }, [cargar]);

  // La gerencia lo ve todo menos el equipo, y no puede cambiar nada: el
  // servidor lo rechazaría igual, aquí solo se le ahorran botones inútiles.
  const soloLectura = user.rol !== "admin";
  const TABS = [
    { id: "resumen", label: "Resumen" },
    { id: "historial", label: "Historial" },
    { id: "carta", label: "Carta" },
    { id: "banco", label: "Banco" },
    ...(soloLectura ? [] : [{ id: "equipo", label: "Equipo" }]),
    { id: "ajustes", label: "Ajustes" },
  ];
  const conFiltros = tab === "resumen" || tab === "historial";
  // ¿El rango elegido entra en la zona ya anonimizada por el borrado RGPD?
  // Se compara contra el inicio del día 30 -1 para que el rango "30 días" no
  // dispare el aviso por unas horas de diferencia.
  const corteRgpd = new Date();
  corteRgpd.setHours(0, 0, 0, 0);
  corteRgpd.setDate(corteRgpd.getDate() - 30);
  const desdeSel = rangoFechas(rango, fechas).desde;
  const antiguos = conFiltros && !isNaN(desdeSel) && desdeSel < corteRgpd;

  return (
    <div className="adm">
      <header className="adm-cab">
        <div className="adm-marca">
          <LtbMark size={22} style={{ color: "#f6f1e9" }} />
          <div>
            <h1>Administración</h1>
            <p>{user.nombre}{soloLectura ? " · gerencia (solo consulta)" : ""}</p>
          </div>
        </div>
        <nav className="adm-tabs" aria-label="Secciones del panel">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} aria-current={tab === t.id ? "page" : undefined}>{t.label}</button>
          ))}
        </nav>
        <div className="adm-cab-acciones">
          {!soloLectura && <a href="/cocina" className="adm-btn adm-btn--suave">Cocina</a>}
          <button onClick={salir} className="adm-btn adm-btn--suave">Salir</button>
        </div>
      </header>

      <main className="adm-main">
        {/* Filtros de rango y local */}
        {conFiltros && (
          <div className="adm-filtros">
            <Selector etiqueta="Periodo" opciones={RANGOS} valor={rango} onCambio={setRango} />
            <Selector
              etiqueta="Local"
              opciones={["", ...Object.keys(LOCALES)].map((id) => ({ id, label: id ? LOCALES[id].name : "Ambos locales" }))}
              valor={localF}
              onCambio={setLocalF}
            />
            <button onClick={cargar} title="Actualizar" aria-label="Actualizar" className="adm-btn adm-actualizar"><Icono n="actualizar" /><span>Actualizar</span></button>
          </div>
        )}

        {/* Rango a medida: cualquier par de fechas, sin límite de antigüedad */}
        {conFiltros && rango === "fechas" && (
          <div className="adm-fechas">
            <label>
              Desde
              <input type="date" className="adm-input" value={fechas.desde} max={fechas.hasta} onChange={(e) => setFechas((f) => ({ ...f, desde: e.target.value }))} />
            </label>
            <label>
              Hasta
              <input type="date" className="adm-input" value={fechas.hasta} min={fechas.desde} max={isoDia(new Date())} onChange={(e) => setFechas((f) => ({ ...f, hasta: e.target.value }))} />
            </label>
          </div>
        )}

        {antiguos && (
          <p className="adm-nota">
            De los pedidos de hace más de 30 días se conservan fecha, local, estado e importe; el nombre, el teléfono y el detalle pueden salir anonimizados (RGPD).
          </p>
        )}

        {error && <Aviso tipo="error">{error}</Aviso>}

        {tab === "resumen" && <Resumen orders={orders} localF={localF} />}
        {tab === "historial" && <Historial orders={orders} />}
        {tab === "carta" && <Carta soloLectura={soloLectura} />}
        {tab === "banco" && <Banco />}
        {tab === "equipo" && !soloLectura && <Equipo user={user} />}
        {tab === "ajustes" && <Ajustes soloLectura={soloLectura} />}
      </main>
    </div>
  );
}

// ── Resumen ──────────────────────────────────────────────────────────────────
function Resumen({ orders, localF }) {
  if (orders === null) return <Cargando />;

  const validos = orders.filter((o) => o.status !== "rechazado" && o.status !== "no_recogido");
  // Ingresos netos: total cobrado menos lo devuelto (parcial o total).
  const ingresos = validos.reduce((s, o) => s + o.total_cents - devueltoDe(o), 0);
  const devoluciones = orders.reduce((s, o) => s + devueltoDe(o), 0);
  const ticketMedio = validos.length ? Math.round(ingresos / validos.length) : 0;
  const rechazados = orders.filter((o) => o.status === "rechazado").length;
  const noRecogidos = orders.filter((o) => o.status === "no_recogido").length;

  // Pedidos por hora (hora de Madrid)
  const porHora = new Array(24).fill(0);
  for (const o of orders) {
    const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", hour: "numeric", hour12: false }).format(new Date(o.created_at))) % 24;
    porHora[h]++;
  }
  const horas = porHora.map((n, h) => ({ h, n })).slice(11); // desde las 11:00
  const maxHora = Math.max(1, ...horas.map((x) => x.n));

  // Top productos
  const prod = new Map();
  for (const o of validos) for (const it of o.items || []) prod.set(it.name, (prod.get(it.name) || 0) + it.qty);
  const top = [...prod.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const maxProd = Math.max(1, ...top.map(([, n]) => n));

  // Reparto por local
  const porLocal = Object.keys(LOCALES).map((id) => ({
    id,
    n: validos.filter((o) => o.local === id).length,
    eur: validos.filter((o) => o.local === id).reduce((s, o) => s + o.total_cents - devueltoDe(o), 0),
  }));

  const pendientes = orders.filter((o) => o.status === "nuevo" || o.status === "aceptado" || o.status === "lista").length;
  const maxLocal = Math.max(1, ...porLocal.map((l) => l.eur));

  // Altura del gráfico: se redondea hacia arriba a un número par para que la
  // línea de en medio también marque pedidos enteros.
  const techo = Math.ceil(maxHora / 2) * 2;

  return (
    <div className="adm-pila">
      <div className="adm-panel adm-cifras">
        <Cifra titulo="Pedidos" valor={validos.length} nota={rechazados || noRecogidos ? `+ ${rechazados} rechazados · ${noRecogidos} sin recoger` : "ninguno rechazado"} />
        <Cifra titulo="Ingresos netos" valor={fmtEUR(ingresos)} nota={devoluciones > 0 ? `ventas del periodo · ${fmtEUR(devoluciones)} devueltos` : "ventas del periodo, ya sin devoluciones"} />
        <Cifra titulo="Ticket medio" valor={validos.length ? fmtEUR(ticketMedio) : "—"} />
        <Cifra titulo="Pendientes ahora" valor={pendientes} nota="nuevos + en cocina + listas" clase={pendientes > 0 ? "adm-cifra--viva" : ""} />
      </div>

      <div className={`adm-graficos ${localF ? "adm-graficos--dos" : ""}`}>
        <section className="adm-panel">
          <h2 className="adm-titulo">Pedidos por hora</h2>
          <div className="adm-horas">
            {[techo, techo / 2, 0].map((n) => (
              <div key={n} className="adm-horas-linea" style={{ bottom: `${(n / techo) * 100}%` }}><span>{n}</span></div>
            ))}
            {horas.map(({ h, n }) => (
              <div key={h} className="adm-hora" tabIndex={n ? 0 : undefined} role="img" aria-label={`${h}:00, ${n} pedido${n === 1 ? "" : "s"}`}>
                {n > 0 && (
                  <div className="adm-hora-barra" style={{ height: `${(n / techo) * 100}%` }}>
                    <b>{n}</b>
                    <span className="adm-hora-globo">{h}:00 — {n} pedido{n === 1 ? "" : "s"}</span>
                  </div>
                )}
                <i>{h}</i>
              </div>
            ))}
          </div>
        </section>

        <section className="adm-panel">
          <h2 className="adm-titulo">Más pedidos</h2>
          {top.length === 0 && <p className="adm-vacio">Sin datos en este periodo.</p>}
          <div className="adm-barras">
            {top.map(([name, n]) => (
              <div key={name}>
                <div className="adm-barra-texto"><span>{name}</span><strong>{n}</strong></div>
                <div className="adm-barra"><div style={{ width: `${(n / maxProd) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        </section>

        {!localF && (
          <section className="adm-panel">
            <h2 className="adm-titulo">Por local</h2>
            <div className="adm-barras">
              {porLocal.map((l) => (
                <div key={l.id}>
                  <div className="adm-barra-texto"><NombreLocal id={l.id} /><strong>{fmtEUR(l.eur)}</strong></div>
                  <div className="adm-barra" style={{ "--tono": LOCALES[l.id].rgb }}><div style={{ width: `${(l.eur / maxLocal) * 100}%` }} /></div>
                  <div className="adm-barra-nota">{l.n} pedidos</div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

// ── Historial ────────────────────────────────────────────────────────────────
function Historial({ orders }) {
  const [busca, setBusca] = useState("");
  const [abierto, setAbierto] = useState(null);
  const [limite, setLimite] = useState(120);

  // Al cambiar de periodo o de búsqueda se vuelve a la primera tanda.
  useEffect(() => { setLimite(120); }, [orders, busca]);

  if (orders === null) return <Cargando />;

  const q = busca.trim().toLowerCase();
  const filtrados = q
    ? orders.filter((o) => o.code.toLowerCase().includes(q) || o.nombre.toLowerCase().includes(q) || o.telefono.includes(q))
    : orders;

  const exportCSV = () => {
    const dec = (c) => (c / 100).toFixed(2).replace(".", ",");
    // Productos − Promo + Envío = Total, para que la cuenta se pueda seguir.
    const filas = [["Fecha", "Hora", "Nº", "Local", "Cliente", "Teléfono", "Estado", "Cobro", "Productos €", "Promo web €", "Envío €", "Total €", "Devuelto €", "Neto €", "Artículos"]];
    for (const o of filtrados) {
      const productos = (o.items || []).reduce((s, it) => s + (it.lineCents || 0), 0);
      filas.push([
        fechaDe(o.created_at), horaDe(o.created_at), o.code, LOCALES[o.local]?.name || o.local,
        o.nombre, o.telefono, estadoDe(o).label,
        esOnline(o) ? "Online" : "En el local",
        dec(productos), dec(o.promo_cents || 0), dec(o.envio_cents || 0),
        dec(o.total_cents), dec(devueltoDe(o)), dec(o.total_cents - devueltoDe(o)),
        (o.items || []).map((it) => `${it.qty}x ${it.name}${it.variant ? ` ${it.variant}` : ""} (${dec(it.lineCents || 0)})`).join(" | "),
      ]);
    }
    const csv = filas.map((f) => f.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(";")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    a.download = `pedidos-terracita-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="adm-pila">
      <Cuadre orders={orders} />

      <div className="adm-busqueda">
        <div className="adm-buscador">
          <Icono n="buscar" />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nº, nombre o teléfono" aria-label="Buscar por nº, nombre o teléfono" className="adm-input" />
        </div>
        <span className="adm-nota">{filtrados.length} pedido{filtrados.length === 1 ? "" : "s"}</span>
        <button onClick={exportCSV} disabled={filtrados.length === 0} className="adm-btn"><Icono n="descargar" />Exportar CSV</button>
      </div>

      {filtrados.length === 0 && <div className="adm-panel adm-vacio">No hay pedidos en este periodo.</div>}

      {filtrados.length > 0 && (
        <div className="adm-panel adm-pedidos">
          <div className="adm-pedido-fila adm-pedidos-cab" aria-hidden="true">
            <span>Nº</span><span>Fecha</span><span>Estado</span><span>Local</span><span>Cliente</span><span /><span className="adm-pedido-importe">Productos</span><span />
          </div>
          {filtrados.slice(0, limite).map((o) => {
            const e = estadoDe(o);
            const open = abierto === o.id;
            return (
              <div key={o.id} className={`adm-pedido ${open ? "adm-pedido--abierto" : ""}`}>
                <button onClick={() => setAbierto(open ? null : o.id)} aria-expanded={open} className="adm-pedido-fila">
                  <span className="adm-pedido-codigo">#{o.code}</span>
                  <span className="adm-pedido-fecha">{fechaDe(o.created_at)} · {horaDe(o.created_at)}</span>
                  <span className="adm-pedido-estado"><Etiqueta tono={e.color}>{e.label}</Etiqueta></span>
                  <span className="adm-pedido-local"><NombreLocal id={o.local} /></span>
                  <span className="adm-pedido-nombre">{o.nombre}</span>
                  <span className="adm-pedido-marcas">
                    {o.programado_para && <Etiqueta tono="190 178 255" title={`Programado para las ${horaDe(o.programado_para)}`}>Programado</Etiqueta>}
                    {o.entrega === "domicilio" && <Etiqueta tono="255 140 90">Domicilio</Etiqueta>}
                    {o.pago_estado === "pagado" && <span className="adm-pagado"><Icono n="hecho" size={14} />Pagado</span>}
                    {o.pago_estado === "reembolso_parcial" && <Etiqueta tono="255 190 110" title={`Devuelto ${fmtEUR(o.reembolsado_cents || 0)}`}>Devuelto parcial</Etiqueta>}
                    {o.pago_estado === "reembolsado" && <Etiqueta>Devuelto</Etiqueta>}
                  </span>
                  {/* Importe bruto (suma de productos, sin promo ni envío) en grande;
                      debajo, lo cobrado si es distinto. */}
                  <span className="adm-pedido-importe" title="Importe bruto: suma de los productos, sin promo ni envío">
                    <strong>{fmtEUR(brutoDe(o))}</strong>
                    {brutoDe(o) !== o.total_cents && <small>cobrado {fmtEUR(o.total_cents)}</small>}
                  </span>
                  <span className="adm-pedido-flecha"><Icono n="flecha" /></span>
                </button>
                {open && (
                  <div className="adm-pedido-detalle">
                    <div className="adm-pedido-datos">
                      <div>
                        Tel. <a href={`tel:${o.telefono}`}>{o.telefono}</a>
                        {o.ready_at && <> · lista ~{horaDe(o.ready_at)}</>}
                      </div>
                      {o.nota && <div className="adm-pedido-nota">Nota: {o.nota}</div>}
                    </div>
                    <Desglose o={o} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {filtrados.length > limite && (
        <button onClick={() => setLimite((n) => n + 200)} className="adm-btn adm-centrado">
          Ver más ({filtrados.length - limite} pedido{filtrados.length - limite === 1 ? "" : "s"} más)
        </button>
      )}
    </div>
  );
}

// ── Desglose de un pedido ────────────────────────────────────────────────────
// De dónde sale el total: cada producto con lo que costó, la promo web, el
// envío y lo devuelto. Sin esto, "9,90 + 10,90 + 1,50" no daba los 17,35 € que
// se cobraron y parecía un error (era el 50 % de la segunda hamburguesa).
// Importe bruto de un pedido: la suma de sus productos, sin promo ni envío.
const brutoDe = (o) => (o.items || []).reduce((s, it) => s + (it.lineCents || 0), 0);

function Desglose({ o }) {
  const items = o.items || [];
  const productos = brutoDe(o);
  const promo = o.promo_cents || 0;
  const envio = o.envio_cents || 0;
  const devuelto = devueltoDe(o);
  // Pedidos de antes de guardar la promo aparte: si no cuadra, se enseña la
  // diferencia como descuento en vez de esconderla.
  const sinExplicar = productos - promo + envio - o.total_cents;

  const fila = (etiqueta, valor, clase = "") => (
    <div className={`adm-suma-fila ${clase}`}><span>{etiqueta}</span><span>{valor}</span></div>
  );

  return (
    <div className="adm-recibo">
      {items.map((it, i) => (
        <div key={i} className="adm-recibo-item">
          <div className="adm-suma-fila">
            <span>
              <strong>{it.qty}×</strong> {it.name}{it.variant ? ` (${it.variant})` : ""}
              {it.qty > 1 && it.unitCents ? <small> · {fmtEUR(it.unitCents)} c/u</small> : null}
              {it.descuento ? <b className="adm-oferta"> · oferta −{it.descuento} %</b> : null}
            </span>
            <span>{fmtEUR(it.lineCents || 0)}</span>
          </div>
          {it.upgrade && <div className="adm-recibo-sub">+ {it.upgrade}</div>}
          {it.pan && <div className="adm-recibo-sub">Pan: {it.pan}</div>}
          {(it.extras || []).map((x) => <div key={x} className="adm-recibo-sub">+ {x}</div>)}
          {it.nota && <div className="adm-recibo-sub adm-pedido-nota">Nota: {it.nota}</div>}
        </div>
      ))}

      <div className="adm-recibo-total">
        {(promo > 0 || envio > 0 || sinExplicar !== 0) && fila("Productos", fmtEUR(productos))}
        {promo > 0 && fila("Promo web (50 % en la 2ª hamburguesa)", `− ${fmtEUR(promo)}`, "adm-oferta")}
        {sinExplicar > 0 && fila("Descuento aplicado", `− ${fmtEUR(sinExplicar)}`, "adm-oferta")}
        {envio > 0 && fila("Envío a domicilio", `+ ${fmtEUR(envio)}`)}
        {fila(devuelto > 0 ? "Cobrado" : "Total cobrado", fmtEUR(o.total_cents), "adm-fuerte")}
        {devuelto > 0 && fila("Devuelto al cliente", `− ${fmtEUR(devuelto)}`, "adm-resta")}
        {devuelto > 0 && fila("Neto", fmtEUR(o.total_cents - devuelto), "adm-fuerte")}
      </div>
    </div>
  );
}

// ── Cuadre ───────────────────────────────────────────────────────────────────
// Lo cobrado por la pasarela en el periodo, menos las devoluciones. Lo que
// acaba entrando en el banco, con sus comisiones, está en la pestaña Banco.
function Cuadre({ orders }) {
  const online = orders.filter(esOnline);
  const bruto = online.reduce((s, o) => s + o.total_cents, 0);
  const devuelto = online.reduce((s, o) => s + devueltoDe(o), 0);
  const enLocal = orders.filter((o) => !esOnline(o) && o.status !== "rechazado" && o.status !== "no_recogido");
  const enLocalCents = enLocal.reduce((s, o) => s + o.total_cents, 0);

  if (online.length === 0 && enLocal.length === 0) return null;

  return (
    <section className="adm-panel">
      <h2 className="adm-titulo adm-titulo--pegado">Cuadre</h2>
      <div className="adm-cifras adm-cifras--medias">
        <Cifra titulo="Cobrado online" valor={fmtEUR(bruto)} nota={`${online.length} cobro${online.length === 1 ? "" : "s"}`} />
        {devuelto > 0 && <Cifra titulo="Devoluciones" valor={`− ${fmtEUR(devuelto)}`} clase="adm-cifra--resta" />}
        <Cifra titulo="Neto cobrado" valor={fmtEUR(bruto - devuelto)} clase="adm-cifra--clave" />
        {enLocal.length > 0 && <Cifra titulo="Cobrado en el local" valor={fmtEUR(enLocalCents)} nota={`${enLocal.length} pedido${enLocal.length === 1 ? "" : "s"}`} />}
      </div>
    </section>
  );
}

// ── Carta ────────────────────────────────────────────────────────────────────
// Precios, disponibilidad, ofertas y alta/baja de productos. La carta de
// src/menu.js es la base: aquí solo se guarda lo que se cambia, y cada cosa
// tiene su vuelta atrás. El servidor cobra siempre con lo que se ve aquí.
// ─────────────────────────────────────────────────────────────────────────────

// 12,90 € → 1290 céntimos. Devuelve null si lo escrito no es un precio.
function aCentimos(txt) {
  const limpio = String(txt).replace(/[^0-9.,]/g, "").replace(",", ".");
  if (!limpio) return null;
  const n = Math.round(Number(limpio) * 100);
  return Number.isFinite(n) && n >= 0 && n <= 100000 ? n : null;
}
const aEuros = (cents) => (cents / 100).toFixed(2).replace(".", ",");

// Añadidos, panes y acompañamientos: solo tienen precio.
const GRUPOS_SUELTOS = [
  { id: "extras", label: "Añadidos", lista: EXTRAS, prefijo: ID_EXTRA },
  { id: "panes", label: "Panes", lista: PANES, prefijo: ID_PAN },
  { id: "upgrades", label: "Acompañamientos", lista: UPGRADES, prefijo: ID_UPGRADE },
];

function Carta({ soloLectura = false }) {
  const [precios, setPrecios] = useState(null);
  const [productos, setProductos] = useState([]);
  const [cartaLocal, setCartaLocal] = useState({});
  const [grupo, setGrupo] = useState("smash");
  const [editando, setEditando] = useState(null); // producto en edición o { nuevo: true }
  const [error, setError] = useState(null);
  const [aviso, setAviso] = useState(null);

  const menu = useMemo(() => fusionarCarta(productos), [productos]);
  const categorias = useMemo(() => menu.filter((c) => !c.soloCarta), [menu]);

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const [pr, pd, aj] = await Promise.all([
        authFetch("/api/precios").then((r) => r.json()),
        authFetch("/api/productos").then((r) => r.json()),
        fetch("/api/ajustes", { cache: "no-store" }).then((r) => r.json()),
      ]);
      if (pr.error) setError(pr.error);
      else if (pd.error) setError(pd.error);
      setPrecios(pr.precios || {});
      setProductos(pd.productos || []);
      setCartaLocal(aj.carta || {});
    } catch (e) {
      setError(e.message);
      setPrecios({});
    }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const llamar = async (url, opciones, exito) => {
    setError(null);
    setAviso(null);
    try {
      const res = await authFetch(url, opciones);
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || `Error ${res.status}`);
      if (d.precios) setPrecios(d.precios);
      if (d.productos) setProductos(d.productos);
      if (exito) setAviso(exito);
      return d;
    } catch (e) {
      setError(e.message);
      return null;
    }
  };

  const guardarPrecio = (itemId, variantId, cents, nombre) =>
    llamar("/api/precios", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemId, variantId, cents }),
    }, cents === null ? `${nombre}: precio de la carta restaurado.` : `${nombre}: ${aEuros(cents)} € guardado.`);

  const guardarLocal = async (local, itemId, cambios) => {
    const actual = cartaLocal[local]?.[itemId] || {};
    const cuerpo = { local, itemId, agotado: !!actual.agotado, descuento: actual.descuento || 0, ...cambios };
    const d = await llamar("/api/carta", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cuerpo),
    });
    if (d) setCartaLocal((prev) => ({ ...prev, [local]: { ...(prev[local] || {}), [itemId]: { agotado: cuerpo.agotado, descuento: cuerpo.descuento } } }));
  };

  const quitarProducto = async (item) => {
    const delCodigo = !item.nuevo;
    const texto = delCodigo
      ? `¿Quitar "${item.name}" de la carta?\n\nComo viene de la carta base, se ocultará de la web. Podrás recuperarlo desde el botón "Ocultos".`
      : `¿Borrar "${item.name}"? Se creó desde aquí, así que se borra del todo.`;
    if (!window.confirm(texto)) return;
    await llamar(`/api/productos?id=${encodeURIComponent(item.id)}`, { method: "DELETE" }, `"${item.name}" ya no aparece en la carta.`);
  };

  const recuperar = (p) =>
    llamar("/api/productos", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: p.id, categoria: p.categoria, nombre: p.nombre, variantes: p.variantes }),
    }, `"${p.nombre}" vuelve a la carta.`);

  if (precios === null) return <Cargando />;

  const ocultos = productos.filter((p) => p.oculto);
  const sueltos = GRUPOS_SUELTOS.find((g) => g.id === grupo);
  const categoria = categorias.find((c) => c.id === grupo);

  return (
    <div className="adm-pila">
      {error && <Aviso tipo="error">{error}</Aviso>}
      {aviso && <Aviso tipo="ok">{aviso}</Aviso>}

      <div className="adm-filtros adm-filtros--carta">
        <Selector etiqueta="Categoría" opciones={[...categorias, ...GRUPOS_SUELTOS]} valor={grupo} onCambio={setGrupo} salta />
        {categoria && !soloLectura && (
          <button onClick={() => setEditando({ nuevo: true, categoria: categoria.id })} className="adm-btn adm-btn--acc">+ Nuevo producto</button>
        )}
      </div>

      {categoria && categoria.items.length > 0 && (
        <div className="adm-panel adm-lista">
          {categoria.items.map((item) => (
            <ProductoCard
              key={item.id}
              soloLectura={soloLectura}
              item={item}
              precios={precios}
              cartaLocal={cartaLocal}
              onPrecio={guardarPrecio}
              onLocal={guardarLocal}
              onEditar={() => setEditando({ item })}
              onQuitar={() => quitarProducto(item)}
            />
          ))}
        </div>
      )}

      {sueltos && (
        <section className="adm-panel adm-lista">
          <h2 className="adm-titulo">{sueltos.label}</h2>
          {sueltos.lista.map((x) => (
            <div key={x.id} className="adm-suelto">
              <span className="adm-suelto-nombre">
                {x.label}
                {x.locales && <Etiqueta>Solo {x.locales.map((id) => LOCALES[id]?.corto || id).join(" y ")}</Etiqueta>}
              </span>
              {soloLectura ? (
                <PrecioFijo cents={precioDe(precios, sueltos.prefijo(x.id), "u", x.cents)} base={x.cents} />
              ) : (
                <PrecioInput
                  itemId={sueltos.prefijo(x.id)}
                  variantId="u"
                  base={x.cents}
                  precios={precios}
                  nombre={x.label}
                  onGuardar={guardarPrecio}
                />
              )}
            </div>
          ))}
        </section>
      )}

      {ocultos.length > 0 && (
        <details className="adm-panel adm-desplegable">
          <summary>Ocultos de la carta ({ocultos.length})</summary>
          <div>
            {ocultos.map((p) => (
              <div key={p.id} className="adm-suelto">
                <span className="adm-suelto-nombre">{p.nombre}</span>
                {!soloLectura && <button onClick={() => recuperar(p)} className="adm-btn">Recuperar</button>}
              </div>
            ))}
          </div>
        </details>
      )}

      <p className="adm-nota">
        {soloLectura
          ? "Modo consulta: ves los precios, ofertas y agotados vigentes, pero los cambios los hace un administrador."
          : "Todo lo que cambies aquí se ve al instante en la web y es lo que cobra el servidor. Los productos de la carta base no se borran: se ocultan, y se recuperan desde arriba."}
      </p>

      {editando && (
        <ProductoModal
          datos={editando}
          categorias={categorias}
          onCerrar={() => setEditando(null)}
          onGuardar={async (cuerpo, mensaje) => {
            const d = await llamar("/api/productos", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(cuerpo),
            }, mensaje);
            if (d) setEditando(null);
          }}
        />
      )}
    </div>
  );
}

// Tarjeta de un producto: precios por variante, disponibilidad y oferta.
// Precio en modo consulta: el vigente, y el de la carta si se cambió.
function PrecioFijo({ cents, base }) {
  return (
    <span className="adm-precio-fijo">
      {cents !== base && <span className="adm-antes">antes {aEuros(base)} €</span>}
      <strong>{aEuros(cents)} €</strong>
    </span>
  );
}

function ProductoCard({ item, precios, cartaLocal, onPrecio, onLocal, onEditar, onQuitar, soloLectura = false }) {
  return (
    <article className={`adm-producto ${soloLectura ? "adm-producto--consulta" : ""}`}>
      <div className="adm-producto-info">
        <h3>
          {item.name}
          {item.tag && <Etiqueta tono="255 140 90">{item.tag}</Etiqueta>}
          {item.nuevo && <Etiqueta tono="120 220 130">creado aquí</Etiqueta>}
          {item.locales && <Etiqueta>Solo {item.locales.map((id) => LOCALES[id]?.corto || id).join(" y ")}</Etiqueta>}
        </h3>
        {item.desc && <p>{item.desc}</p>}
      </div>

      {!soloLectura && (
        <div className="adm-producto-acciones">
          <button onClick={onEditar} className="adm-btn"><Icono n="editar" />Editar</button>
          <button onClick={onQuitar} className="adm-btn adm-btn--mal">Quitar</button>
        </div>
      )}

      <div className="adm-producto-precios">
        {(item.variants || []).map((v) => (
          <div key={v.id} className="adm-variante">
            <span>{v.label || "Precio"}</span>
            {soloLectura
              ? <PrecioFijo cents={precioDe(precios, item.id, v.id, v.cents)} base={v.cents} />
              : <PrecioInput itemId={item.id} variantId={v.id} base={v.cents} precios={precios} nombre={item.name} onGuardar={onPrecio} />}
          </div>
        ))}
      </div>

      <div className="adm-producto-locales">
        {LOCALES_WEB.filter((l) => enLocal(item, l.id)).map(({ id }) => {
          const estado = cartaLocal[id]?.[item.id] || {};
          const agotado = !!estado.agotado;
          return (
            <div key={id} className="adm-producto-local">
              <NombreLocal id={id} corto />
              <button
                onClick={() => onLocal(id, item.id, { agotado: !agotado })}
                disabled={soloLectura}
                className={`adm-dispo ${agotado ? "adm-dispo--no" : ""}`}
              >
                <Icono n={agotado ? "cerrar" : "hecho"} size={14} />{agotado ? "Agotado" : "Disponible"}
              </button>
              {soloLectura
                ? estado.descuento ? <b className="adm-oferta">oferta −{estado.descuento} %</b> : null
                : <DescuentoInput valor={estado.descuento || 0} onGuardar={(descuento) => onLocal(id, item.id, { descuento })} />}
            </div>
          );
        })}
      </div>
    </article>
  );
}

function PrecioInput({ itemId, variantId, base, precios, nombre, onGuardar }) {
  const vigente = precioDe(precios, itemId, variantId, base);
  const cambiado = vigente !== base;
  const [txt, setTxt] = useState(aEuros(vigente));
  useEffect(() => { setTxt(aEuros(vigente)); }, [vigente]);

  const cents = aCentimos(txt);
  const sinGuardar = cents !== null && cents !== vigente;

  return (
    <div className="adm-precio">
      {cambiado && (
        <span className="adm-precio-antes">
          <span className="adm-antes">antes {aEuros(base)} €</span>
          <button onClick={() => onGuardar(itemId, variantId, null, nombre)} title={`Volver al precio de la carta: ${aEuros(base)} €`} className="adm-btn adm-btn--suave">Volver</button>
        </span>
      )}
      <span className="adm-unidad" data-unidad="€">
        <input
          value={txt}
          onChange={(e) => setTxt(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && sinGuardar) onGuardar(itemId, variantId, cents, nombre); }}
          inputMode="decimal"
          aria-label={`Precio de ${nombre}${variantId !== "u" ? " " + variantId : ""}`}
          aria-invalid={cents === null}
          className={`adm-input ${sinGuardar ? "adm-input--sin-guardar" : ""}`}
        />
      </span>
      <button onClick={() => onGuardar(itemId, variantId, cents, nombre)} disabled={!sinGuardar} className="adm-btn adm-btn--acc">Guardar</button>
    </div>
  );
}

// Oferta por local: % de descuento sobre el precio del producto.
function DescuentoInput({ valor, onGuardar }) {
  const [txt, setTxt] = useState(String(valor || ""));
  useEffect(() => { setTxt(valor ? String(valor) : ""); }, [valor]);
  const n = Math.min(90, Math.max(0, Math.floor(Number(txt) || 0)));
  const sinGuardar = n !== (valor || 0);
  return (
    <span className={`adm-unidad adm-unidad--dto ${valor ? "adm-unidad--activa" : ""}`} data-unidad="% dto.">
      <input
        value={txt}
        onChange={(e) => setTxt(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && sinGuardar) onGuardar(n); }}
        onBlur={() => sinGuardar && onGuardar(n)}
        inputMode="numeric"
        placeholder="0"
        aria-label="Descuento en por ciento"
        title="Oferta: % de descuento en este local"
        className="adm-input"
      />
    </span>
  );
}

// Alta y edición de un producto.
function ProductoModal({ datos, categorias, onCerrar, onGuardar }) {
  const item = datos.item;
  const nuevo = !!datos.nuevo;
  const delCodigo = item && !item.nuevo;
  const [f, setF] = useState({
    nombre: item?.name || "",
    nombre_en: item?.nameEn || "",
    descripcion: item?.desc || "",
    descripcion_en: item?.descEn || "",
    etiqueta: item?.tag || "",
    categoria: datos.categoria || categorias[0]?.id,
  });
  const [variantes, setVariantes] = useState(
    nuevo ? [{ label: "", precio: "" }] : (item?.variants || []).map((v) => ({ label: v.label, precio: aEuros(v.cents) }))
  );
  const set = (k) => (e) => setF((prev) => ({ ...prev, [k]: e.target.value }));

  const guardar = () => {
    const cuerpo = {
      ...(item ? { id: item.id } : {}),
      categoria: f.categoria,
      nombre: f.nombre.trim(),
      nombre_en: f.nombre_en.trim() || null,
      descripcion: f.descripcion.trim() || null,
      descripcion_en: f.descripcion_en.trim() || null,
      etiqueta: f.etiqueta.trim() || null,
    };
    if (nuevo) {
      cuerpo.variantes = variantes
        .filter((v) => aCentimos(v.precio) !== null)
        .map((v) => ({ id: v.label ? v.label.toLowerCase() : "u", label: v.label.trim(), cents: aCentimos(v.precio) }));
    }
    onGuardar(cuerpo, nuevo ? `"${cuerpo.nombre}" añadido a la carta.` : `"${cuerpo.nombre}" actualizado.`);
  };

  const campo = (etiqueta, k, opciones = {}) => (
    <label className="adm-campo">
      <span>{etiqueta}</span>
      {opciones.area
        ? <textarea value={f[k]} onChange={set(k)} rows={2} className="adm-input" />
        : <input value={f[k]} onChange={set(k)} className="adm-input" />}
    </label>
  );

  return (
    <Ventana titulo={nuevo ? "Nuevo producto" : "Editar producto"} onCerrar={onCerrar}>
      <div className="adm-form">
        {nuevo && (
          <label className="adm-campo">
            <span>Categoría</span>
            <select value={f.categoria} onChange={set("categoria")} className="adm-input">
              {categorias.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
        )}

        {campo("Nombre", "nombre")}
        {campo("Descripción", "descripcion", { area: true })}
        {campo("Etiqueta (opcional: Nuevo, Picante…)", "etiqueta")}

        <details className="adm-desplegable">
          <summary>Versión en inglés (opcional)</summary>
          <div className="adm-form">
            {campo("Nombre en inglés", "nombre_en")}
            {campo("Descripción en inglés", "descripcion_en", { area: true })}
            <p className="adm-nota">Si lo dejas vacío, en la web en inglés se ve el texto en español.</p>
          </div>
        </details>

        {nuevo && (
          <div className="adm-campo">
            <span>Precios</span>
            {variantes.map((v, i) => (
              <div key={i} className="adm-nueva-variante">
                <input
                  value={v.label}
                  onChange={(e) => setVariantes((prev) => prev.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                  placeholder={variantes.length > 1 ? "Simple / Doble…" : "Sin nombre"}
                  aria-label={`Nombre de la opción ${i + 1}`}
                  className="adm-input"
                />
                <span className="adm-unidad" data-unidad="€">
                  <input
                    value={v.precio}
                    onChange={(e) => setVariantes((prev) => prev.map((x, j) => (j === i ? { ...x, precio: e.target.value } : x)))}
                    placeholder="0,00"
                    inputMode="decimal"
                    aria-label={`Precio de la opción ${i + 1}`}
                    className="adm-input"
                  />
                </span>
                {variantes.length > 1 && (
                  <button onClick={() => setVariantes((prev) => prev.filter((_, j) => j !== i))} aria-label="Quitar esta opción" className="adm-btn adm-btn--icono"><Icono n="cerrar" /></button>
                )}
              </div>
            ))}
            {variantes.length < 4 && (
              <button onClick={() => setVariantes((prev) => [...prev, { label: "", precio: "" }])} className="adm-btn adm-btn--corto">+ Otra opción</button>
            )}
          </div>
        )}

        {delCodigo && (
          <p className="adm-nota">
            Este producto viene de la carta base: aquí se le cambian los textos. Los precios se editan en su tarjeta.
          </p>
        )}

        <div className="adm-acciones adm-acciones--pie">
          <button onClick={onCerrar} className="adm-btn">Cancelar</button>
          <button onClick={guardar} disabled={!f.nombre.trim()} className="adm-btn adm-btn--acc">Guardar</button>
        </div>
      </div>
    </Ventana>
  );
}

// ── Banco ────────────────────────────────────────────────────────────────────
// Liquidaciones y facturas tal como las da la API de MONEI. Por liquidación:
// neto = bruto + comisiones (negativas) + retenido (negativo) + liberado.
// En una liquidación abierta MONEI aún no ha retenido nada y trae en
// reservedAmount, en positivo, la reserva anterior que liberará al cerrarla.
const fechaCorta = (t) => (t ? new Date(t * 1000).toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "2-digit" }) : "—");

const ESTADO_LIQ = {
  COMPLETED: { label: "Transferida", color: "120 220 130" },
  PENDING: { label: "Pendiente", color: "255 197 49" },
  SUSPENDED: { label: "Pendiente", color: "255 197 49" },
  FAILED: { label: "Fallida", color: "255 100 80" },
};

const METODO_LIQ = { card: "Tarjeta", bizum: "Bizum" };

// Importe con signo explícito, para que las columnas se lean como una suma.
const conSigno = (c) => (c ? `${c < 0 ? "−" : "+"} ${fmtEUR(Math.abs(c))}` : "—");

// Periodos del filtro, por fecha de liquidación. null = sin límite.
const FILTROS_BANCO = [
  { id: "total", label: "Total" },
  { id: "mes", label: "Este mes" },
  { id: "mesAnterior", label: "Mes anterior" },
  { id: "3meses", label: "Últimos 3 meses" },
  { id: "anio", label: "Este año" },
  { id: "fechas", label: "Fechas" },
];

function rangoBanco(id, fechas) {
  const hoy = new Date();
  const inicioMes = (desplazamiento) => new Date(hoy.getFullYear(), hoy.getMonth() + desplazamiento, 1).getTime();
  if (id === "mes") return { desde: inicioMes(0), hasta: inicioMes(1) };
  if (id === "mesAnterior") return { desde: inicioMes(-1), hasta: inicioMes(0) };
  if (id === "3meses") return { desde: inicioMes(-2), hasta: inicioMes(1) };
  if (id === "anio") return { desde: new Date(hoy.getFullYear(), 0, 1).getTime(), hasta: new Date(hoy.getFullYear() + 1, 0, 1).getTime() };
  if (id === "fechas") {
    const desde = new Date(`${fechas.desde}T00:00:00`).getTime();
    const hasta = new Date(`${fechas.hasta}T00:00:00`).getTime() + DIA;
    return Number.isFinite(desde) && Number.isFinite(hasta) ? { desde, hasta } : null;
  }
  return null;
}

function Banco() {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState(null);
  const [filtro, setFiltro] = useState("total");
  const [fechas, setFechas] = useState(() => ({ desde: isoDia(new Date(Date.now() - 30 * DIA)), hasta: isoDia(new Date()) }));

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const res = await authFetch("/api/liquidaciones");
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || `Error ${res.status}`);
      setDatos(d);
    } catch (e) {
      setError(e.message);
      setDatos({ ready: false, settlements: [], invoices: [] });
    }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  if (datos === null) return <Cargando />;

  const todas = datos.settlements || [];
  const todasFacturas = datos.invoices || [];
  const esCerrada = (s) => s.status === "COMPLETED";
  const esAbierta = (s) => s.status === "PENDING" || s.status === "SUSPENDED";
  const suma = (lista, campo) => lista.reduce((a, s) => a + (s[campo] || 0), 0);

  // Lo que depende del periodo elegido: liquidaciones por su fecha de pago y
  // facturas por su fecha de emisión (las dos en segundos).
  const rango = rangoBanco(filtro, fechas);
  const dentro = (seg) => !rango || (seg * 1000 >= rango.desde && seg * 1000 < rango.hasta);
  const liq = todas.filter((s) => dentro(s.scheduledAt));
  const facturas = todasFacturas.filter((f) => dentro(f.createdAt));
  const cerradas = liq.filter(esCerrada);

  const bruto = suma(cerradas, "grossVolume");
  const comisiones = suma(cerradas, "acquirerFees");
  const retenido = suma(cerradas, "reservedAmount");
  const liberado = suma(cerradas, "releasedAmount");
  const transferido = suma(cerradas, "netVolume");
  const facturado = facturas.reduce((a, f) => a + (f.totalAmount || 0), 0);

  // Lo que es de hoy, sea cual sea el periodo: la reserva que sigue en MONEI
  // (retenida menos liberada en todas las cerradas, igual a la que traen las
  // abiertas) y la comprobación con la web, que solo cuadra sobre el total.
  const cerradasTodas = todas.filter(esCerrada);
  const abiertasTodas = todas.filter(esAbierta);
  const enReserva = -(suma(cerradasTodas, "reservedAmount") + suma(cerradasTodas, "releasedAmount"));
  const reservaPorMetodo = abiertasTodas.filter((s) => s.reservedAmount > 0);
  const brutoAbierto = suma(abiertasTodas, "grossVolume");
  const web = datos.web;
  const webNeto = web ? web.cobrado - web.devuelto : null;
  const brutoMonei = suma(cerradasTodas, "grossVolume") + brutoAbierto;
  const diferencia = webNeto == null ? null : webNeto - brutoMonei;

  const fmtRango = (r) => {
    if (!r) return "";
    const f = (ms) => new Date(ms).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" });
    return `${f(r.desde)} – ${f(r.hasta - DIA)}`;
  };

  const fila = (etiqueta, valor, opts = {}) => (
    <div key={opts.clave} className={`adm-suma-fila ${opts.clase || ""}`}>
      <span>{etiqueta}{opts.nota && <small>{opts.nota}</small>}</span>
      <span>{valor}</span>
    </div>
  );

  return (
    <div className="adm-pila">
      {error && <Aviso tipo="error">{error}</Aviso>}

      {!datos.ready && !error && (
        <Aviso>Sin conexión con MONEI en este entorno (falta la clave). En producción esta pestaña enseña las liquidaciones reales.</Aviso>
      )}

      {todas.length > 0 && (
        <div className="adm-filtros">
          <Selector etiqueta="Periodo" opciones={FILTROS_BANCO} valor={filtro} onCambio={setFiltro} />
          {filtro === "fechas" && (
            <span className="adm-fechas">
              <input type="date" aria-label="Desde" className="adm-input" value={fechas.desde} max={fechas.hasta} onChange={(e) => setFechas((v) => ({ ...v, desde: e.target.value }))} />
              a
              <input type="date" aria-label="Hasta" className="adm-input" value={fechas.hasta} min={fechas.desde} onChange={(e) => setFechas((v) => ({ ...v, hasta: e.target.value }))} />
            </span>
          )}
          {rango && <span className="adm-nota">{fmtRango(rango)}</span>}
        </div>
      )}

      {todas.length > 0 && (
        <div className="adm-dos">
          {/* De lo cobrado al banco */}
          <section className="adm-panel adm-suma">
            <h2 className="adm-titulo">De MONEI al banco</h2>
            {cerradas.length === 0 && <p className="adm-nota">Ninguna liquidación transferida en este periodo.</p>}
            {fila("Bruto liquidado", fmtEUR(bruto), { nota: `${cerradas.length} ${cerradas.length === 1 ? "liquidación" : "liquidaciones"}` })}
            {fila("Comisiones descontadas", conSigno(comisiones), { clase: "adm-resta" })}
            {fila("Reserva retenida", conSigno(retenido), { clase: "adm-resta" })}
            {fila("Reserva liberada", conSigno(liberado), { clase: "adm-mas" })}
            {fila("Transferido al banco", fmtEUR(transferido), { clase: "adm-resultado adm-resultado--acc" })}
            {fila("Comisiones facturadas", conSigno(-facturado), { nota: "recibo domiciliado aparte", clase: "adm-resta" })}
            {fila("Neto en cuenta", fmtEUR(transferido - facturado), { clase: "adm-resultado" })}
          </section>

          <section className="adm-panel adm-suma">
            <h2 className="adm-titulo">Pendiente de recibir</h2>
            {fila("Reserva retenida ahora", fmtEUR(enReserva), { clase: "adm-fuerte" })}
            {reservaPorMetodo.map((s) => fila(METODO_LIQ[s.payMethod] || s.payMethod, fmtEUR(s.reservedAmount), { clave: s.id, nota: `se libera al cerrar la liquidación del ${fechaCorta(s.scheduledAt)}` }))}
            {brutoAbierto > 0 && fila("Cobros aún sin liquidar", fmtEUR(brutoAbierto))}

            <h2 className="adm-titulo adm-titulo--segundo">Comprobación (total)</h2>
            {web ? (
              <>
                {fila("Cobrado en la web", fmtEUR(webNeto), { nota: `${web.cobros} cobros, sin ${fmtEUR(web.devuelto)} devueltos` })}
                {fila("Volumen en MONEI", fmtEUR(brutoMonei))}
                {fila(diferencia === 0 ? "Coinciden" : "Diferencia", diferencia === 0 ? "0,00 €" : conSigno(diferencia), { clase: `adm-resultado ${diferencia === 0 ? "adm-mas" : "adm-resta"}` })}
              </>
            ) : (
              <p className="adm-nota">Sin datos de pedidos para comparar.</p>
            )}
          </section>
        </div>
      )}

      {todas.length > 0 && (
        <section className="adm-panel adm-lista">
          <div className="adm-titulo adm-titulo--boton">
            <h2>Liquidaciones</h2>
            <button onClick={cargar} title="Actualizar" className="adm-btn"><Icono n="actualizar" />Actualizar</button>
          </div>
          <div className="adm-tabla-caja" tabIndex={0} role="region" aria-label="Tabla de liquidaciones">
            <table className="adm-tabla">
              <thead>
                <tr>
                  <th>Fecha</th><th>Periodo</th><th>Bruto</th><th>Comisiones</th><th>Retenido</th><th>Liberado</th><th>Neto</th>
                </tr>
              </thead>
              <tbody>
                {liq.length === 0 && <tr><td colSpan={7} className="adm-vacio">No hay liquidaciones en este periodo.</td></tr>}
                {liq.map((s) => {
                  const e = ESTADO_LIQ[s.status] || { label: s.status, color: "150 160 150" };
                  const abierta = s.status !== "COMPLETED";
                  return (
                    <tr key={s.id} className={abierta ? "adm-abierta" : ""}>
                      <td>
                        {fechaCorta(s.scheduledAt)}
                        <div className="adm-tabla-estado">
                          <Etiqueta tono={e.color}>{e.label}</Etiqueta>
                          <small>{METODO_LIQ[s.payMethod] || s.payMethod}</small>
                        </div>
                      </td>
                      <td>{fechaCorta(s.periodStartAt)} – {fechaCorta(s.periodEndAt)}</td>
                      <td>{fmtEUR(s.grossVolume || 0)}</td>
                      <td className="adm-resta">{conSigno(s.acquirerFees)}</td>
                      <td className="adm-resta">{abierta ? <small>al cerrar</small> : conSigno(s.reservedAmount)}</td>
                      <td className="adm-mas">
                        {abierta ? (s.reservedAmount ? <>{conSigno(s.reservedAmount)}<small>al cerrar</small></> : "—") : conSigno(s.releasedAmount)}
                      </td>
                      <td className="adm-tabla-neto">
                        {(s.netVolume || 0) < 0 ? conSigno(s.netVolume) : fmtEUR(s.netVolume || 0)}
                        {abierta && <small>saldo provisional</small>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="adm-nota adm-tabla-pie">
            Neto = bruto − comisiones − retenido + liberado. MONEI retiene el 10 % de cada liquidación y lo libera en la siguiente del mismo método de pago. En las liquidaciones pendientes el neto es el saldo que muestra MONEI hasta ese momento.
          </p>
        </section>
      )}

      {facturas.length > 0 && (
        <section className="adm-panel adm-suma">
          <h2 className="adm-titulo">Facturas de comisiones · {fmtEUR(facturado)}</h2>
          {facturas.map((f) => fila(f.number, fmtEUR(f.totalAmount || 0), { clave: f.number, nota: fechaCorta(f.createdAt) }))}
        </section>
      )}
    </div>
  );
}

// ── Equipo ───────────────────────────────────────────────────────────────────
// Cuentas de acceso: quién entra, con qué rol y a qué local, y desde cuándo.
// Las contraseñas no se pueden ver (Supabase las guarda cifradas): solo se
// pueden poner nuevas.

const ROL_INFO = {
  admin: { label: "Admin", tono: "255 197 49", acceso: "/admin y /cocina, todo", texto: "Todo, incluida la gestión del equipo. Solo para quien mantiene la web." },
  gerencia: { label: "Gerencia", tono: "150 190 255", acceso: "/admin, solo consulta", texto: "Ve ventas, historial, banco, carta y ajustes. No puede cambiar nada ni ver el equipo." },
  empleado: { label: "Empleado", tono: "120 220 130", acceso: "/cocina", texto: "Solo el panel de cocina. Con local asignado, solo ve ese local." },
};

// "hace 3 días", "hoy a las 21:28", "nunca"
function cuando(iso) {
  if (!iso) return "nunca";
  const d = new Date(iso);
  const dias = Math.floor((Date.now() - d.getTime()) / 86400000);
  const hora = d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });
  if (dias < 1 && new Date().toDateString() === d.toDateString()) return `hoy a las ${hora}`;
  if (dias < 2) return `ayer a las ${hora}`;
  if (dias < 30) return `hace ${dias} días`;
  return d.toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric", timeZone: "Europe/Madrid" });
}

const fechaCuenta = (iso) =>
  iso ? new Date(iso).toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric", timeZone: "Europe/Madrid" }) : "—";

function RolChip({ rol, local }) {
  const info = ROL_INFO[rol] || { label: rol || "Sin rol", tono: "200 192 182" };
  return (
    <Etiqueta tono={info.tono}>
      {info.label}{rol === "empleado" && ` · ${local ? LOCALES[local]?.name || local : "los dos locales"}`}
    </Etiqueta>
  );
}

// Selector de rol + local, compartido por el alta y la edición.
function RolYLocal({ rol, local, onChange, bloqueado }) {
  return (
    <>
      <div className="adm-campo">
        <span>Rol</span>
        <div className="adm-roles">
          {Object.entries(ROL_INFO).map(([id, info]) => (
            <button
              key={id}
              type="button"
              disabled={bloqueado}
              aria-pressed={rol === id}
              onClick={() => onChange({ rol: id, local: id === "empleado" ? local : "" })}
              className="adm-rol"
              style={{ "--tono": info.tono }}
            >
              <strong>{info.label}</strong>
              <small>{info.texto}</small>
            </button>
          ))}
        </div>
        {bloqueado && <p className="adm-nota">No puedes cambiarte el rol a ti mismo.</p>}
      </div>
      {rol === "empleado" && (
        <label className="adm-campo">
          <span>Local</span>
          <select value={local} onChange={(e) => onChange({ rol, local: e.target.value })} className="adm-input">
            <option value="">Los dos locales</option>
            {Object.values(LOCALES).filter((o) => o.pedidosWeb || o.id === local).map((o) => <option key={o.id} value={o.id}>Solo {o.name}</option>)}
          </select>
        </label>
      )}
    </>
  );
}

function Equipo({ user }) {
  const [usuarios, setUsuarios] = useState(null);
  const [error, setError] = useState(null);
  const [ok, setOk] = useState(null);
  const [form, setForm] = useState({ email: "", nombre: "", password: "", rol: "empleado", local: "" });
  const [creando, setCreando] = useState(false);
  const [editando, setEditando] = useState(null); // id de la cuenta abierta

  const cargar = useCallback(async () => {
    setError(null);
    try {
      const res = await authFetch("/api/usuarios");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
      setUsuarios(data.users || []);
    } catch (e) {
      setError(e.message);
      setUsuarios([]);
    }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const llamar = async (opciones, exito) => {
    setError(null); setOk(null);
    try {
      const res = await authFetch("/api/usuarios" + (opciones.query || ""), {
        method: opciones.method,
        headers: { "Content-Type": "application/json" },
        body: opciones.body ? JSON.stringify(opciones.body) : undefined,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
      setOk(exito);
      await cargar();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  };

  const crear = async () => {
    if (form.rol === "admin" && !window.confirm(`¿Crear a ${form.nombre} como ADMINISTRADOR?\n\nTendrá acceso a todo: ventas, precios, devoluciones y gestión del equipo.`)) return;
    setCreando(true);
    const hecho = await llamar(
      { method: "POST", body: { ...form, local: form.local || null } },
      `Cuenta creada para ${form.nombre}. Ya puede entrar con su email y la contraseña que le has puesto.`
    );
    if (hecho) setForm({ email: "", nombre: "", password: "", rol: "empleado", local: "" });
    setCreando(false);
  };

  const guardar = async (u, cambios) => {
    if (cambios.rol === "admin" && u.rol !== "admin" && !window.confirm(`¿Dar a ${u.nombre} el rol de ADMINISTRADOR?\n\nTendrá acceso a todo: ventas, precios, devoluciones y gestión del equipo.`)) return false;
    const hecho = await llamar({ method: "PATCH", body: { id: u.id, ...cambios, local: cambios.local || null } }, `Cambios de ${cambios.nombre || u.nombre} guardados.`);
    if (hecho) setEditando(null);
    return hecho;
  };

  // Cuenta a la que se le está poniendo contraseña (abre el formulario).
  const [cambiandoPass, setCambiandoPass] = useState(null);
  const cambiarPass = (u) => setCambiandoPass(u);
  const guardarPass = async (u, password) => {
    const propia = u.id === user.id;
    const hecho = await llamar(
      { method: "PATCH", body: { id: u.id, password } },
      propia
        ? "Tu contraseña está cambiada. La próxima vez que entres, usa la nueva."
        : `Contraseña de ${u.nombre} cambiada. Díselo por un canal privado.`
    );
    if (hecho) setCambiandoPass(null);
    return hecho;
  };

  const borrar = (u) => {
    if (!window.confirm(`¿Eliminar la cuenta de ${u.nombre} (${u.email})?\n\nDejará de poder entrar al momento. No se puede deshacer.`)) return;
    llamar({ method: "DELETE", query: `?id=${encodeURIComponent(u.id)}` }, `Cuenta de ${u.nombre} eliminada.`);
  };

  if (usuarios === null) return <Cargando />;

  const nAdmins = usuarios.filter((u) => u.rol === "admin").length;
  const nGerencia = usuarios.filter((u) => u.rol === "gerencia").length;
  const nEmpleados = usuarios.filter((u) => u.rol === "empleado").length;
  const resumen = [
    { n: usuarios.length, t: usuarios.length === 1 ? "cuenta" : "cuentas" },
    { n: nAdmins, t: nAdmins === 1 ? "admin" : "admins" },
    ...(nGerencia ? [{ n: nGerencia, t: "gerencia" }] : []),
    { n: nEmpleados, t: nEmpleados === 1 ? "empleado" : "empleados" },
  ];
  const sinCocina = LOCALES_WEB.filter((l) => !usuarios.some((u) => u.rol === "empleado" && (u.local === l.id || !u.local)));
  const puedeCrear = form.email && form.nombre.trim().length >= 2 && form.password.length >= 8 && !creando;

  return (
    <div className="adm-equipo">
      <section className="adm-panel adm-lista">
        <div className="adm-titulo adm-titulo--boton">
          <h2>Cuentas de acceso</h2>
          <span className="adm-nota">
            {resumen.map((r, i) => <span key={i}>{i > 0 && " · "}<strong>{r.n}</strong> {r.t}</span>)}
          </span>
        </div>
        {error && <Aviso tipo="error">{error}</Aviso>}
        {ok && <Aviso tipo="ok">{ok}</Aviso>}

        {usuarios.map((u) => (
          <FichaCuenta
            key={u.id}
            u={u}
            esYo={u.id === user.id}
            abierta={editando === u.id}
            onAbrir={() => setEditando(editando === u.id ? null : u.id)}
            onGuardar={(c) => guardar(u, c)}
            onPass={() => cambiarPass(u)}
            onBorrar={() => borrar(u)}
            unicoAdmin={u.rol === "admin" && nAdmins <= 1}
          />
        ))}
        {usuarios.length === 0 && !error && <p className="adm-vacio">Todavía no hay cuentas.</p>}

        {sinCocina.length > 0 && (
          <Aviso>
            {sinCocina.map((l) => l.name).join(" y ")} no {sinCocina.length === 1 ? "tiene" : "tienen"} ninguna cuenta de cocina: hace falta una para su tablet.
          </Aviso>
        )}
      </section>

      <section className="adm-panel">
        <h2 className="adm-titulo">Nueva cuenta</h2>
        <div className="adm-form">
          <label className="adm-campo"><span>Nombre</span><input value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Juan, Cocina Teatinos…" className="adm-input" /></label>
          <label className="adm-campo"><span>Email (será su usuario)</span><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="off" className="adm-input" /></label>
          <label className="adm-campo"><span>Contraseña (mín. 8 caracteres)</span><input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" className="adm-input" /></label>
          <RolYLocal rol={form.rol} local={form.local} onChange={(c) => setForm({ ...form, ...c })} />
          <button onClick={crear} disabled={!puedeCrear} className="adm-btn adm-btn--acc">
            {creando ? "Creando…" : form.rol === "admin" ? "Crear administrador" : "Crear cuenta"}
          </button>
        </div>

        <div className="adm-saber">
          <h3>Bueno saber</h3>
          <ul>
            <li>Entran en <b>/cocina</b> o <b>/admin</b> con su email y contraseña.</li>
            <li>Para dueños y administración, usa <b>Gerencia</b>: lo ven todo sin poder romper nada.</li>
            <li>Las contraseñas no se pueden ver ni recuperar: si alguien la olvida, ponle una nueva con el botón <b>Contraseña</b>.</li>
            <li>Cuando alguien deje de trabajar con vosotros, elimina su cuenta ese mismo día.</li>
            <li>Siempre tiene que quedar al menos un administrador.</li>
          </ul>
        </div>
      </section>

      {cambiandoPass && (
        <ModalPass
          u={cambiandoPass}
          propia={cambiandoPass.id === user.id}
          unicoAdmin={cambiandoPass.rol === "admin" && nAdmins <= 1}
          onCerrar={() => setCambiandoPass(null)}
          onGuardar={(password) => guardarPass(cambiandoPass, password)}
        />
      )}
    </div>
  );
}

// Poner una contraseña nueva. Se escribe DOS veces y sin autocorrección: con el
// prompt() del navegador, una errata (o el móvil poniendo la primera letra en
// mayúscula) dejaba la cuenta con una contraseña que nadie conocía.
function ModalPass({ u, propia, unicoAdmin, onCerrar, onGuardar }) {
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [ver, setVer] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const problema =
    p1.length > 0 && p1.length < 8 ? "Mínimo 8 caracteres."
      : p1 !== p1.trim() ? "No puede empezar ni terminar con un espacio."
      : p2.length > 0 && p1 !== p2 ? "Las dos contraseñas no coinciden."
      : null;
  const valida = p1.length >= 8 && p1 === p1.trim() && p1 === p2;

  const campo = (valor, set, etiqueta, enfocar) => (
    <label className="adm-campo">
      <span>{etiqueta}</span>
      <input
        type={ver ? "text" : "password"}
        value={valor}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && valida && !guardando) enviar(); }}
        autoFocus={enfocar}
        autoComplete="new-password"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className="adm-input"
      />
    </label>
  );

  const enviar = async () => {
    setGuardando(true);
    await onGuardar(p1);
    setGuardando(false);
  };

  return (
    <Ventana titulo={propia ? "Tu contraseña" : "Contraseña nueva"} ancho={440} onCerrar={onCerrar}>
      <p className="adm-nota adm-ventana-sub">{u.nombre} · {u.email}</p>

      <form onSubmit={(e) => { e.preventDefault(); if (valida && !guardando) enviar(); }} className="adm-form">
        {propia && unicoAdmin && (
          <Aviso tipo="ojo">
            Eres el único administrador: si la olvidas, nadie puede ponerte otra desde el panel. Guárdala en un gestor de contraseñas antes de cerrar sesión.
          </Aviso>
        )}
        {/* El navegador asocia la contraseña a este usuario para ofrecer guardarla */}
        <input type="text" name="username" value={u.email} readOnly autoComplete="username" hidden />
        {campo(p1, setP1, "Nueva contraseña (mín. 8 caracteres)", true)}
        {campo(p2, setP2, "Repítela")}
        <label className="adm-casilla">
          <input type="checkbox" checked={ver} onChange={(e) => setVer(e.target.checked)} />
          Mostrar lo que escribo
        </label>
        {problema && <Aviso tipo="error">{problema}</Aviso>}
        {valida && <Aviso tipo="ok">Coinciden</Aviso>}
        <div className="adm-acciones adm-acciones--pie">
          <button type="button" onClick={onCerrar} className="adm-btn">Cancelar</button>
          <button type="submit" disabled={!valida || guardando} className="adm-btn adm-btn--acc">
            {guardando ? "Guardando…" : "Cambiar contraseña"}
          </button>
        </div>
      </form>
    </Ventana>
  );
}

// Una cuenta: datos a la vista y, al abrirla, su edición.
function FichaCuenta({ u, esYo, abierta, onAbrir, onGuardar, onPass, onBorrar, unicoAdmin }) {
  const [f, setF] = useState({ nombre: u.nombre, rol: u.rol, local: u.local || "" });
  const [guardando, setGuardando] = useState(false);
  useEffect(() => { if (abierta) setF({ nombre: u.nombre, rol: u.rol, local: u.local || "" }); }, [abierta, u.nombre, u.rol, u.local]);

  const cambiado = f.nombre.trim() !== u.nombre || f.rol !== u.rol || (f.local || "") !== (u.local || "");
  const dato = (titulo, valor) => (
    <div><dt>{titulo}</dt><dd>{valor}</dd></div>
  );

  return (
    <article className={`adm-cuenta ${abierta ? "adm-cuenta--abierta" : ""}`}>
      <div className="adm-cuenta-cab">
        <div className="adm-avatar" style={{ "--tono": (ROL_INFO[u.rol] || {}).tono || "200 192 182" }} aria-hidden="true">
          {(u.nombre || u.email || "?").trim().charAt(0).toUpperCase()}
        </div>
        <div className="adm-cuenta-quien">
          <h3>{u.nombre} {esYo && <small>(tú)</small>}</h3>
          <p>{u.email}</p>
        </div>
      </div>

      <div className="adm-acciones adm-cuenta-acciones">
        <button onClick={onAbrir} aria-expanded={abierta} className="adm-btn">{abierta ? "Cerrar" : <><Icono n="editar" />Editar</>}</button>
        <button onClick={onPass} title="Poner una contraseña nueva" className="adm-btn"><Icono n="llave" />Contraseña</button>
        {!esYo && <button onClick={onBorrar} disabled={unicoAdmin} title={unicoAdmin ? "Es el único administrador" : "Eliminar cuenta"} className="adm-btn adm-btn--mal"><Icono n="papelera" />Eliminar</button>}
      </div>

      <div className="adm-cuenta-pie">
        <RolChip rol={u.rol} local={u.local} />
        <dl className="adm-cuenta-datos">
          {dato("Acceso", ROL_INFO[u.rol]?.acceso || "—")}
          {dato("Último acceso", cuando(u.ultimoAcceso))}
          {dato("Cuenta creada", fechaCuenta(u.creada))}
        </dl>
      </div>

      {abierta && (
        <div className="adm-form adm-cuenta-form">
          <label className="adm-campo"><span>Nombre</span><input value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} className="adm-input" /></label>
          <RolYLocal rol={f.rol} local={f.local} onChange={(c) => setF({ ...f, ...c })} bloqueado={esYo} />
          <div className="adm-acciones adm-acciones--pie">
            <button onClick={onAbrir} className="adm-btn">Cancelar</button>
            <button
              onClick={async () => { setGuardando(true); await onGuardar({ nombre: f.nombre.trim(), rol: f.rol, local: f.local }); setGuardando(false); }}
              disabled={!cambiado || guardando || f.nombre.trim().length < 2}
              className="adm-btn adm-btn--acc"
            >
              {guardando ? "Guardando…" : "Guardar cambios"}
            </button>
          </div>
          <p className="adm-nota">El email no se puede cambiar: si cambia, crea una cuenta nueva y elimina esta.</p>
        </div>
      )}
    </article>
  );
}

// ── Ajustes ──────────────────────────────────────────────────────────────────
function Ajustes({ soloLectura = false }) {
  const [ajustes, setAjustes] = useState(null);
  const [error, setError] = useState(null);
  const [guardando, setGuardando] = useState(null);

  // Sin caché: la respuesta pública lleva stale-while-revalidate y aquí hay que
  // ver el estado real (la cocina también abre y cierra desde su panel).
  useEffect(() => {
    fetch("/api/ajustes", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setAjustes(d.ajustes || {}))
      .catch(() => setAjustes({}));
  }, []);

  const guardar = async (local, pausado, motivo) => {
    setGuardando(local); setError(null);
    try {
      const res = await authFetch("/api/ajustes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ local, pausado, motivo }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
      setAjustes(data.ajustes);
    } catch (e) { setError(e.message); }
    setGuardando(null);
  };

  if (ajustes === null) return <Cargando />;

  return (
    <div className="adm-pila">
      {error && <Aviso tipo="error">{error}</Aviso>}
      <div className="adm-dos adm-dos--fijo">
        {LOCALES_WEB.map((o) => (
          <AjusteLocal key={o.id} loc={o} ajuste={ajustes[o.id] || { pausado: false, motivo: "" }} guardando={guardando === o.id} onSave={guardar} soloLectura={soloLectura} />
        ))}
      </div>
      <p className="adm-nota">
        Al pausar un local, la web deja de aceptar pedidos online al instante —tampoco programados— y el cliente ve el motivo y el teléfono.
        La cocina también puede cerrar y reabrir su propio local desde <a href="/cocina">su panel</a>, sin pasar por aquí.
        Los horarios normales se editan en <code>src/locales.js</code>.
      </p>
    </div>
  );
}

function AjusteLocal({ loc, ajuste, guardando, onSave, soloLectura = false }) {
  const [pausado, setPausado] = useState(ajuste.pausado);
  const [motivo, setMotivo] = useState(ajuste.motivo || "");
  const cambio = pausado !== ajuste.pausado || motivo !== (ajuste.motivo || "");

  return (
    <section className={`adm-panel adm-ajuste ${ajuste.pausado ? "adm-ajuste--pausado" : ""}`}>
      <div className="adm-ajuste-cab">
        <h2><NombreLocal id={loc.id} /></h2>
        <Etiqueta tono={ajuste.pausado ? "255 130 105" : "120 220 130"}>{ajuste.pausado ? "Pausado" : "Aceptando pedidos"}</Etiqueta>
      </div>

      {ajuste.pausado && ajuste.desde && <p className="adm-nota">Cerrado desde las {horaDe(ajuste.desde)}.</p>}

      {soloLectura ? (
        <p className="adm-nota">
          {ajuste.pausado ? (ajuste.motivo ? `Motivo que ve el cliente: «${ajuste.motivo}»` : "Pausado sin motivo.") : "La web acepta pedidos online de este local."}
        </p>
      ) : (
        <div className="adm-form">
          <label className="adm-interruptor">
            Pausar pedidos online en este local
            <input type="checkbox" checked={pausado} onChange={(e) => setPausado(e.target.checked)} />
          </label>

          {pausado && (
            <label className="adm-campo">
              <span>Motivo (lo ve el cliente)</span>
              <input value={motivo} onChange={(e) => setMotivo(e.target.value.slice(0, 140))} placeholder="p. ej. cocina saturada, volvemos en un rato" className="adm-input" />
            </label>
          )}

          <button onClick={() => onSave(loc.id, pausado, motivo)} disabled={!cambio || guardando} className="adm-btn adm-btn--acc adm-btn--corto">
            {guardando ? "Guardando…" : "Guardar"}
          </button>
        </div>
      )}
    </section>
  );
}

// Siluetas mientras llegan los datos.
function Cargando() {
  return (
    <div className="adm-pila" role="status">
      <span className="sr-only">Cargando…</span>
      <div className="adm-silueta" style={{ height: 104 }} />
      <div className="adm-silueta" style={{ height: 260 }} />
    </div>
  );
}
