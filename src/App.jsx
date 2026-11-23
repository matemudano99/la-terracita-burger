import { lazy, Suspense, useEffect } from "react";
import { Analytics } from "@vercel/analytics/react";
import Landing from "./Landing";
import LegalPage, { LEGAL_ROUTES } from "./LegalPage";
import { LOCALES, CARTA_POR_DEFECTO } from "./locales";
import { ponerSeo } from "./site";

// Carga diferida: el visitante de la portada no descarga el código de pedidos.
const PedirPage = lazy(() => import("./pedir/PedirPage"));
const CocinaPage = lazy(() => import("./cocina/CocinaPage"));
const AdminPage = lazy(() => import("./admin/AdminPage"));
const PagoSimulado = lazy(() => import("./pedir/PagoSimulado"));
const CartaPage = lazy(() => import("./carta/CartaPage"));

// Descripción de cada ruta para Google. Las que no deben salir en buscadores
// (paneles internos, pago de prueba y direcciones que no existen) van con
// indexable: false.
const DESCRIPCIONES = {
  "/": null, // usa la de index.html
  "/pedir": "Pide online en La Terracita Burger: smash burgers Angus para recoger en el local o a domicilio en Rincón de la Victoria. Pago seguro por adelantado.",
  "/carta/teatinos": "Carta de La Terracita Burger Teatinos (Málaga): smash burgers de ternera Angus Dry Age, camperos, entrantes y postres con precios.",
  "/carta/rincon": "Carta de La Terracita Burger Rincón de la Victoria: smash burgers de ternera Angus Dry Age, camperos, entrantes y postres con precios.",
};
const PRIVADAS = ["/cocina", "/admin", "/pago-simulado"];

function seoDe(path) {
  if (PRIVADAS.includes(path)) return { ruta: path, indexable: false };
  if (path in DESCRIPCIONES) return { ruta: path, descripcion: DESCRIPCIONES[path] };
  if (LEGAL_ROUTES.includes(path)) return { ruta: path };
  // /carta a secas o un local que no existe muestran la carta por defecto.
  if (path === "/carta" || path.startsWith("/carta/")) return { ruta: `/carta/${CARTA_POR_DEFECTO}`, indexable: false };
  // Cualquier otra dirección muestra la portada: que Google no la indexe.
  return { ruta: "/", indexable: false };
}

function App() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  let page;
  if (path === "/pedir") page = <PedirPage />;
  // /carta/teatinos y /carta/rincon: la carta de ese local (lo que abre el QR
  // de cada uno). /carta a secas, o un local que no existe, abre la de Teatinos.
  else if (path === "/carta" || path.startsWith("/carta/")) {
    const id = path.slice("/carta/".length);
    page = <CartaPage local={LOCALES[id] ? id : CARTA_POR_DEFECTO} />;
  }
  else if (path === "/cocina") page = <CocinaPage />;
  else if (path === "/admin") page = <AdminPage />;
  else if (path === "/pago-simulado") page = <PagoSimulado />;
  else if (LEGAL_ROUTES.includes(path)) page = <LegalPage path={path} />;
  else page = <Landing />;

  // Etiquetas para Google según la ruta (canónica, descripción, noindex).
  useEffect(() => { ponerSeo(seoDe(path)); }, [path]);

  return (
    <>
      <Suspense fallback={null}>{page}</Suspense>
      <Analytics />
    </>
  );
}

export default App;
