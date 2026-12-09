// Starting «Ключові запити» of alphadigitalua.com — the owner's keyword draft (uk, ринок Україна; 2026-12-08).
// Seeded once, when the tables are empty; after that everything is edited in the CRM («＋ запит», «прибрати»).
// Cities are not added on purpose: the site has no city pages (no doorways).
export const SEO_SEED: { name: string; kind: "SERVICE" | "BRAND"; page: string | null; keys: string[] }[] = [
  {
    name: "Розробка сайтів", kind: "SERVICE", page: "/",
    keys: ["розробка сайтів", "розробка сайтів під ключ", "замовити сайт", "створення сайтів", "веб-студія", "сайт за 3 дні", "швидка розробка сайту"],
  },
  { name: "Лендінг", kind: "SERVICE", page: "/landing", keys: ["створення лендінгу", "замовити лендінг", "лендінг під ключ", "односторінковий сайт"] },
  { name: "Корпоративний сайт", kind: "SERVICE", page: "/corporate", keys: ["корпоративний сайт", "створення корпоративного сайту", "сайт для компанії"] },
  { name: "Інтернет-магазин", kind: "SERVICE", page: "/shop", keys: ["створення інтернет-магазину", "розробка інтернет-магазину", "інтернет-магазин під ключ"] },
  { name: "Редизайн", kind: "SERVICE", page: "/redesign", keys: ["редизайн сайту", "оновлення сайту", "переробити сайт"] },
  {
    name: "Без підписок", kind: "SERVICE", page: "/",
    keys: ["сайт без підписки", "сайт замість конструктора", "альтернатива конструкторам", "сайт із заявками в telegram"],
  },
  { name: "Кейси", kind: "SERVICE", page: "/cases", keys: ["приклади сайтів", "портфоліо веб-студії"] },
  { name: "Нові сторінки (ще немає)", kind: "SERVICE", page: null, keys: ["сайт-візитка", "seo-просування"] },
  {
    name: "Інші мови (гіпотези)", kind: "SERVICE", page: null,
    keys: [
      "разработка сайтов", "создание сайта под ключ", "сайт за 3 дня",
      "website development ukraine", "website in 3 days", "web studio ukraine",
      "strona internetowa w 3 dni", "tworzenie stron internetowych",
    ],
  },
  { name: "Брендові", kind: "BRAND", page: "/", keys: ["alphadigital", "alpha digital", "alphadigitalua", "альфа діджитал"] },
];
/** The site's main query — the card on top of «Ключові запити» */
export const SEO_MAIN_KEY = "розробка сайтів";
