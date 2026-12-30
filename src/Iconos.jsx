// Iconos de los paneles (/admin y /cocina). Son SVG y no emojis para que se
// vean igual en todos los dispositivos. Toman el color del texto que los rodea y son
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
  // Cocina
  reloj: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5.5l3.5 2",
  campana: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z M10 21h4",
  silencio: "M6 16V11a6 6 0 0 1 9-5.2 M18 11v5l1.5 2H8 M10 21h4 M4 3l17 17",
  imprimir: "M7 9V4h10v5 M7 17H4V9h16v8h-3 M7 14h10v6H7z",
  moto: "M6 19a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z M18 19a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z M8.5 16.5h5L16 9V5h-3 M3 11h7v5 M16 9l2 5",
  bolsa: "M5 8h14l1 12H4z M9 8V6.5a3 3 0 0 1 6 0V8",
  telefono: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A15 15 0 0 1 4 5a1 1 0 0 1 1-1z",
  lugar: "M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z M12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  devolver: "M9 6L4 11l5 5 M4 11h10a5 5 0 0 1 0 10h-3",
  mas: "M5 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z M19 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
  carta: "M4 11a8 6 0 0 1 16 0z M4 15h16 M5 15a4 4 0 0 0 4 4h6a4 4 0 0 0 4-4",
  pedidos: "M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6",
  admin: "M4 7h9 M17 7h3 M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z M4 17h3 M11 17h9 M9 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  salir: "M10 4H5v16h5 M9 12h11 M16 8l4 4-4 4",
  pausa: "M8 5v14 M16 5v14",
  abrir: "M7 4.5v15l12-7.5z",
};

export default function Icono({ n, size = 16 }) {
  return (
    <svg className="icono" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={TRAZOS[n]} />
    </svg>
  );
}
