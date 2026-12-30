// ─────────────────────────────────────────────────────────────────────────────
// Almacenamiento de pedidos.
// - Producción: Supabase (tabla `pedidos`) vía su API REST, con la clave
//   service_role. Configura SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en Vercel.
// - Desarrollo local sin Supabase: memoria del proceso (se pierde al reiniciar).
//   En Vercel NUNCA se usa memoria: cada invocación es un proceso distinto.
// ─────────────────────────────────────────────────────────────────────────────

const SUPA_URL = process.env.SUPABASE_URL;
const SUPA_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const TABLE = "pedidos";

export const usingSupabase = Boolean(SUPA_URL && SUPA_KEY);
export const storeReady = usingSupabase || !process.env.VERCEL;

async function supa(path, { method = "GET", body, headers = {} } = {}) {
  const res = await fetch(`${SUPA_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: SUPA_KEY,
      Authorization: `Bearer ${SUPA_KEY}`,
      "Content-Type": "application/json",
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Supabase ${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  }
  // Los upserts sin return=representation responden 201 con cuerpo vacío:
  // no intentes parsear JSON de una respuesta vacía.
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// ── Memoria (solo desarrollo) ────────────────────────────────────────────────
const mem = new Map();

export async function insertOrder(order) {
  if (usingSupabase) {
    const rows = await supa(TABLE, {
      method: "POST",
      body: order,
      headers: { Prefer: "return=representation" },
    });
    return rows[0];
  }
  mem.set(order.id, order);
  if (mem.size > 300) mem.delete(mem.keys().next().value);
  return order;
}

export async function getOrder(id) {
  if (usingSupabase) {
    const rows = await supa(`${TABLE}?id=eq.${encodeURIComponent(id)}&limit=1`);
    return rows[0] || null;
  }
  return mem.get(id) || null;
}

// Nº de pedidos que este teléfono dejó sin recoger desde una fecha.
export async function countNoShows(telefono, sinceISO) {
  if (usingSupabase) {
    const rows = await supa(
      `${TABLE}?telefono=eq.${encodeURIComponent(telefono)}&status=eq.no_recogido&created_at=gte.${encodeURIComponent(sinceISO)}&select=id&limit=10`
    );
    return rows.length;
  }
  return [...mem.values()].filter((o) => o.telefono === telefono && o.status === "no_recogido" && o.created_at >= sinceISO).length;
}

// Pedidos recientes de todos los locales (solo campos antiabuso).
export async function listRecientes(sinceISO) {
  if (usingSupabase) {
    return supa(
      `${TABLE}?created_at=gte.${encodeURIComponent(sinceISO)}&select=telefono,ip,status,created_at&limit=1000`
    );
  }
  return [...mem.values()].filter((o) => o.created_at >= sinceISO);
}

// Con un límite corto, dos días de mucho trabajo perderían pedidos y los totales
// del día de la cocina saldrían de menos.
export async function listOrders(local, sinceISO) {
  if (usingSupabase) {
    return supa(
      `${TABLE}?local=eq.${encodeURIComponent(local)}&created_at=gte.${encodeURIComponent(sinceISO)}&order=created_at.desc&limit=500`
    );
  }
  return [...mem.values()]
    .filter((o) => o.local === local && o.created_at >= sinceISO)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

const HISTORIAL_PAGINA = 1000;
const HISTORIAL_MAX = 20000;

// Historial para el panel de administración (rango de fechas, opcional local).
// Todo lo cobrado online desde el principio y lo devuelto, para comprobarlo
// contra el volumen de MONEI. Un reembolso total anterior a la columna
// acumuladora deja reembolsado_cents a 0: ahí manda pago_estado.
export async function totalesCobrados() {
  const estados = ["pagado", "reembolsado", "reembolso_parcial"];
  let filas;
  if (usingSupabase) {
    filas = await supa(`${TABLE}?select=total_cents,reembolsado_cents,pago_estado&pago_estado=in.(${estados.join(",")})&limit=20000`);
  } else {
    filas = [...mem.values()].filter((o) => estados.includes(o.pago_estado));
  }
  let cobrado = 0;
  let devuelto = 0;
  for (const o of filas) {
    cobrado += o.total_cents || 0;
    devuelto += o.pago_estado === "reembolsado" ? Math.max(o.reembolsado_cents || 0, o.total_cents || 0) : o.reembolsado_cents || 0;
  }
  return { cobros: filas.length, cobrado, devuelto };
}

export async function listHistorial({ desde, hasta, local }) {
  if (usingSupabase) {
    let base = `${TABLE}?created_at=gte.${encodeURIComponent(desde)}&created_at=lte.${encodeURIComponent(hasta)}&order=created_at.desc`;
    if (local) base += `&local=eq.${encodeURIComponent(local)}`;
    // Supabase pagina las respuestas: un rango largo (meses, un año) necesita
    // varias vueltas o el panel enseñaría solo los 1000 pedidos más recientes.
    const out = [];
    while (out.length < HISTORIAL_MAX) {
      const rows = await supa(`${base}&limit=${HISTORIAL_PAGINA}&offset=${out.length}`);
      if (!rows?.length) break;
      out.push(...rows);
      if (rows.length < HISTORIAL_PAGINA) break;
    }
    return out;
  }
  return [...mem.values()]
    .filter((o) => o.created_at >= desde && o.created_at <= hasta && (!local || o.local === local))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

// ¿Existe ya una columna en la tabla `pedidos`? Permite desplegar código que
// usa columnas nuevas ANTES de ejecutar su SQL (el deploy es seguro en
// cualquier orden). Solo se cachea el sí; el no se re-comprueba cada vez.
const cacheColumnas = new Set();
export async function tieneColumna(col) {
  if (!usingSupabase) return true;
  if (cacheColumnas.has(col)) return true;
  try {
    await supa(`${TABLE}?select=${encodeURIComponent(col)}&limit=1`);
    cacheColumnas.add(col);
  } catch {
    return false;
  }
  return true;
}

// ¿Están las columnas de pago? (compatibilidad con el nombre anterior)
export const pagosListos = () => tieneColumna("pago_metodo");

// ── Estado de la carta por local: agotados y descuentos ──────────────────────
const memCarta = new Map(); // clave `${local}|${itemId}`

export async function getCarta(local) {
  if (usingSupabase) {
    const rows = await supa(`carta?local=eq.${encodeURIComponent(local)}&select=item_id,agotado,descuento`);
    return Object.fromEntries(rows.map((r) => [r.item_id, { agotado: !!r.agotado, descuento: r.descuento || 0 }]));
  }
  const out = {};
  for (const [k, v] of memCarta) {
    const [l, item] = k.split("|");
    if (l === local) out[item] = v;
  }
  return out;
}

// Estado de la carta de TODOS los locales en una sola consulta (lo usa
// /api/ajustes, que sirve a todos los visitantes de /pedir).
export async function getCartaTodos() {
  if (usingSupabase) {
    const rows = await supa("carta?select=local,item_id,agotado,descuento");
    const out = {};
    for (const r of rows) {
      (out[r.local] ||= {})[r.item_id] = { agotado: !!r.agotado, descuento: r.descuento || 0 };
    }
    return out;
  }
  const out = {};
  for (const [k, v] of memCarta) {
    const [l, item] = k.split("|");
    (out[l] ||= {})[item] = v;
  }
  return out;
}

export async function setCartaItem(local, itemId, estado) {
  if (usingSupabase) {
    await supa("carta", {
      method: "POST",
      body: { local, item_id: itemId, agotado: estado.agotado, descuento: estado.descuento, updated_at: new Date().toISOString() },
      headers: { Prefer: "resolution=merge-duplicates" },
    });
    return;
  }
  memCarta.set(`${local}|${itemId}`, estado);
}

// ── Precios editados desde /admin ────────────────────────────────────────────
// Solo guarda lo que se ha cambiado: sin fila, manda el precio de src/menu.js.
// Clave `item_id:variant_id`, la misma que usa precioDe() en menu.js.
const memPrecios = new Map();

export async function getPrecios() {
  if (usingSupabase) {
    const rows = await supa("precios?select=item_id,variant_id,cents");
    return Object.fromEntries(rows.map((r) => [`${r.item_id}:${r.variant_id}`, r.cents]));
  }
  return Object.fromEntries(memPrecios);
}

export async function setPrecio(itemId, variantId, cents) {
  if (usingSupabase) {
    await supa("precios", {
      method: "POST",
      body: { item_id: itemId, variant_id: variantId, cents, updated_at: new Date().toISOString() },
      headers: { Prefer: "resolution=merge-duplicates" },
    });
    return;
  }
  memPrecios.set(`${itemId}:${variantId}`, cents);
}

// Quitar el precio editado = volver al de la carta.
export async function borrarPrecio(itemId, variantId) {
  if (usingSupabase) {
    await supa(`precios?item_id=eq.${encodeURIComponent(itemId)}&variant_id=eq.${encodeURIComponent(variantId)}`, { method: "DELETE" });
    return;
  }
  memPrecios.delete(`${itemId}:${variantId}`);
}

// ¿Existe ya la tabla? Permite desplegar antes de ejecutar su SQL.
let cachePrecios = false;
export async function preciosListos() {
  if (!usingSupabase) return true;
  if (cachePrecios) return true;
  try {
    await supa("precios?select=item_id&limit=1");
    cachePrecios = true;
  } catch {
    return false;
  }
  return true;
}

// ── Productos editados o creados desde /admin ────────────────────────────────
// Capa encima de src/menu.js: cambia nombre/descripción, oculta un producto de
// la carta base o añade uno nuevo. Sin filas, la carta es la del código.
const memProductos = new Map();

export async function getProductos() {
  if (usingSupabase) {
    return supa("productos?select=id,categoria,nombre,nombre_en,descripcion,descripcion_en,etiqueta,variantes,oculto&order=id");
  }
  return [...memProductos.values()];
}

export async function setProducto(p) {
  if (usingSupabase) {
    await supa("productos", {
      method: "POST",
      body: { ...p, updated_at: new Date().toISOString() },
      headers: { Prefer: "resolution=merge-duplicates" },
    });
    return;
  }
  memProductos.set(p.id, { ...(memProductos.get(p.id) || {}), ...p });
}

export async function borrarProducto(id) {
  if (usingSupabase) {
    await supa(`productos?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
    return;
  }
  memProductos.delete(id);
}

// ¿Existe ya la tabla? Permite desplegar antes de ejecutar su SQL.
let cacheProductos = false;
export async function productosListos() {
  if (!usingSupabase) return true;
  if (cacheProductos) return true;
  try {
    await supa("productos?select=id&limit=1");
    cacheProductos = true;
  } catch {
    return false;
  }
  return true;
}

// ── Ajustes por local (p. ej. pausar pedidos online) ─────────────────────────
const memAjustes = new Map();

export async function getAjustes() {
  if (usingSupabase) {
    // `desde` = cuándo se hizo el último cambio; el panel lo usa para decir
    // "cerrado desde las 21:14".
    const rows = await supa("ajustes?select=local,pausado,motivo,updated_at");
    return Object.fromEntries(rows.map((r) => [r.local, { pausado: !!r.pausado, motivo: r.motivo || "", desde: r.updated_at || null }]));
  }
  return Object.fromEntries(memAjustes);
}

export async function setAjuste(local, { pausado, motivo }) {
  const desde = new Date().toISOString();
  if (usingSupabase) {
    await supa("ajustes", {
      method: "POST",
      body: { local, pausado, motivo, updated_at: desde },
      headers: { Prefer: "resolution=merge-duplicates" },
    });
    return;
  }
  memAjustes.set(local, { pausado, motivo, desde });
}

export async function updateOrder(id, patch) {
  if (usingSupabase) {
    const rows = await supa(`${TABLE}?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: patch,
      headers: { Prefer: "return=representation" },
    });
    return rows[0] || null;
  }
  const o = mem.get(id);
  if (!o) return null;
  Object.assign(o, patch);
  return o;
}

// ── Intentos fallidos de login (freno a la fuerza bruta) ─────────────────────
// Tabla login_intentos (SQL en supabase/schema.sql). Si la tabla aún no existe
// estas funciones no fallan: devuelven 0 / no hacen nada, y el login sigue
// funcionando como antes, solo que sin límite.
const memIntentos = [];

export async function contarFallosLogin(ip, email, sinceISO) {
  if (usingSupabase) {
    try {
      // Dos consultas sencillas (por IP y por email) y nos quedamos con la mayor.
      const desde = `created_at=gte.${encodeURIComponent(sinceISO)}&select=id&limit=20`;
      const porIp = ip ? await supa(`login_intentos?ip=eq.${encodeURIComponent(ip)}&${desde}`) : [];
      const porEmail = await supa(`login_intentos?email=eq.${encodeURIComponent(email)}&${desde}`);
      return Math.max(porIp.length, porEmail.length);
    } catch {
      return 0;
    }
  }
  const recientes = memIntentos.filter((f) => f.created_at >= sinceISO);
  const porIp = ip ? recientes.filter((f) => f.ip === ip).length : 0;
  const porEmail = recientes.filter((f) => f.email === email).length;
  return Math.max(porIp, porEmail);
}

export async function registrarFalloLogin(ip, email) {
  const fila = { ip, email, created_at: new Date().toISOString() };
  if (usingSupabase) {
    try {
      await supa("login_intentos", { method: "POST", body: fila });
    } catch { /* tabla sin crear: se ignora */ }
    return;
  }
  memIntentos.push(fila);
  if (memIntentos.length > 500) memIntentos.shift();
}
