// ─────────────────────────────────────────────────────────────────────────────
// HAMBURGUESA DEL MES — edita este archivo cada mes.
// Cambia el texto, los ingredientes y las fotos. Para las fotos: pon los .jpg
// nuevos en /assets-src/fotos y ejecuta `npm run optimize:images` para generar
// los .webp en /public/fotos, luego apunta img/img2 a esos .webp (y la
// precarga de index.html a img). La og:image y la foto de la Burger Especial
// en la carta salen solas de img al ejecutar el script.
//
// INGLÉS (opcional): los campos *En (tagEn, hookEn, ingredientsEn, closingEn,
// descEn) son la versión en inglés. Si los dejas vacíos se muestra el español,
// así que la web nunca se rompe si un mes no los traduces.
// ─────────────────────────────────────────────────────────────────────────────
export const BURGER_DEL_MES = {
  mes: "Diciembre",
  name: "La Marismeña",
  tag: "Por tiempo limitado",
  tagEn: "Limited time",
  hook: "Angus, pulled pork y cheddar: la Marismeña llega para quedarse 🐷🧀",
  hookEn: "Angus, pulled pork and cheddar: the Marismeña is here to stay 🐷🧀",
  ingredients: [
    { icon: "🥩", text: "200 g de ternera Angus Dry Age" },
    { icon: "🐷", text: "Pulled pork" },
    { icon: "🧀", text: "Cheddar" },
    { icon: "🤫", text: "Nuestra salsa secreta" },
    { icon: "🧅", text: "Cebolla caramelizada al vino tinto" },
  ],
  ingredientsEn: [
    { icon: "🥩", text: "200 g Dry Aged Angus beef" },
    { icon: "🐷", text: "Pulled pork" },
    { icon: "🧀", text: "Cheddar" },
    { icon: "🤫", text: "Our secret sauce" },
    { icon: "🧅", text: "Red wine caramelised onion" },
  ],
  closing: "Disponible por tiempo limitado en nuestros dos locales: Rincón y Teatinos. ¿Te la vas a perder esta vez? 😏",
  closingEn: "Available for a limited time at both our restaurants: Rincón and Teatinos. Are you missing it this time? 😏",
  price: "", // opcional — se oculta si queda vacío
  // Precios en céntimos para poder pedirla online (aparece como "Burger
  // Especial" en /pedir). Ejemplo: { Simple: 1290, Doble: 1490 } o { u: 1490 }
  // para precio único. Déjalo en null y mostrará "Consulta" sin botón de pedir.
  precioCents: { u: 1590 },
  img: "/fotos/mes-la-marismena-1.webp",
  img2: "/fotos/mes-la-marismena-2.webp",
};
