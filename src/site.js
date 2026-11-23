// Datos de contacto y redes — un solo lugar para actualizar.
export const SITE = {
  instagram: "https://instagram.com/laterracita.burger",
  facebook: "https://www.facebook.com/laterracita.burgers/",
  phones: {
    teatinos: "628053065",
    rincon: "622220826",
  },
};

// ── SEO por ruta ─────────────────────────────────────────────────────────────
// La web es una sola página (index.html) para todas las rutas, así que las
// etiquetas que lee Google se ajustan aquí según la ruta: dirección canónica,
// descripción y si la página se debe indexar o no.
export const DOMINIO = "https://laterracitaburger.com";

// Busca una etiqueta <meta>/<link> en el <head> y, si no existe, la crea.
function etiqueta(tag, attr, valor) {
  let el = document.head.querySelector(`${tag}[${attr}="${valor}"]`);
  if (!el) {
    el = document.createElement(tag);
    el.setAttribute(attr, valor);
    document.head.appendChild(el);
  }
  return el;
}

export function ponerSeo({ ruta, descripcion, indexable = true }) {
  const url = DOMINIO + (ruta === "/" ? "/" : ruta);
  etiqueta("link", "rel", "canonical").setAttribute("href", url);
  etiqueta("meta", "property", "og:url").setAttribute("content", url);
  if (descripcion) {
    etiqueta("meta", "name", "description").setAttribute("content", descripcion);
    etiqueta("meta", "property", "og:description").setAttribute("content", descripcion);
  }
  // noindex: Google no la muestra en resultados (paneles, pago de prueba, 404).
  const robots = document.head.querySelector('meta[name="robots"]');
  if (indexable) robots?.remove();
  else etiqueta("meta", "name", "robots").setAttribute("content", "noindex, nofollow");
}
