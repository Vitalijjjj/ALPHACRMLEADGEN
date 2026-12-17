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

/**
 * Queries every existing database must have (2026-12-17) — added lazily by `ensureSeo`, only the missing ones:
 * a group is created if absent, a key is inserted if absent, a key the owner hid stays hidden, nothing is removed.
 * Spellings are as people search (Search Console / site semantics), hyphenated and not.
 */
export const SEO_KEY_ADDITIONS: { name: string; page: string; keys: string[] }[] = [
  { name: "Розробка сайтів", page: "/", keys: ["створення сайтів", "створення сайту", "розробка сайту", "розробка сайтів під ключ", "создание сайтов", "разработка сайтов"] },
  { name: "Інтернет-магазин", page: "/shop", keys: ["замовити інтернет магазин", "розробка інтернет магазину", "заказать интернет магазин", "интернет магазин под ключ"] },
  { name: "Лендінг", page: "/landing", keys: ["лендинг під ключ", "лендинг ціна", "лендінг ціна", "замовити сайт лендінг", "створення лендингу"] },
  { name: "Корпоративний сайт", page: "/corporate", keys: ["корпоративний сайт ціна", "корпоративний сайт під ключ", "корпоративний сайт для компанії", "заказать корпоративный сайт", "корпоративный сайт под ключ"] },
];
