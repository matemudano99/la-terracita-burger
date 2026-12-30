// Iconos del panel de administración. Son SVG y no emojis para que se vean
// igual en todos los dispositivos. Toman el color del texto que los rodea y son
// decorativos: el texto o el aria-label lo pone siempre el botón.
const TRAZOS = {
  editar: "M4 20h4L19 9l-4-4L4 16v4z M13 7l4 4",
  llave: "M7.5 20a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z M10.7 12.3L20 3 M16 7l3 3",
  papelera: "M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5",
  actualizar: "M20 11a8 8 0 1 0-.6 4 M20 5v6h-6",
  flecha: "M6 9l6 6 6-6",
  cerrar: "M6 6l12 12 M18 6L6 18",
  hecho: "M5 12.5l4.5 4.5L19 7.5",
  aviso: "M12 4L2.5 20h19L12 4z M12 10v4.5 M12 17.4v.1",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 11v5.5 M12 7.6v.1",
  descargar: "M12 4v11 M7 10.5l5 5 5-5 M5 20h14",
  buscar: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M20 20l-4-4",
};

export default function Icono({ n, size = 16 }) {
  return (
    <svg className="adm-icono" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={TRAZOS[n]} />
    </svg>
  );
}
