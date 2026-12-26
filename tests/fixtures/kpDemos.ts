// 5 demo КП (made-up businesses and people) — the text QA (scripts/qa/kp-texts.ts), tests and the demo renders use them
import { DEFAULT_KP, type KpInput } from "@/lib/kp";

export type Demo = Omit<KpInput, "slug" | "date">;
const settings = { ...DEFAULT_KP, telegram: "alphadigital_ua", whatsapp: "380995626453" };
const dental: Demo = {
  lang: "uk", settings,
  lead: { name: "Ірина", projectName: "Стоматологія «Усмішка»", amount: 450, currency: "EUR", service: "Лендинг", niche: "стоматологія" },
  facts: {
    niche: "стоматологія", siteType: "Лендинг", languages: ["uk"], deadline: "3 тижні, до кінця січня",
    needs: ["онлайн-запис на консультацію", "ціни на імпланти", "фото лікарів", "відгуки пацієнтів"],
    pages: [{ name: "Лендинг", blocks: ["Перший екран з офером", "Ціни на імплантацію", "Етапи лікування", "Лікарі", "До і після", "Відгуки пацієнтів", "Питання й відповіді", "Форма запису"] }],
    kpDraft: {
      problem: "Реклама веде на головну, записів мало", solution: "Окремий лендинг під імплантацію з онлайн-записом", timeline: "3 тижні", price: "від 450 €",
      headline: "Сайт, після якого записуються на консультацію", hook: "запис онлайн за 30 секунд", concept: "Довіра до лікаря — ще до візиту",
      audience: "Людина, яка думає про імплант, боїться болю й переплати. Сайт має за хвилину показати лікаря, ціну й етапи — і дати записатися без дзвінка.",
      steps: "Спершу спокій — Лікарі, клініка й теплі фото без страшних кадрів. | Потім ясність — Ціни на імпланти й етапи лікування одним списком. | Одразу запис — Безкоштовна консультація в один дотик, прямо в Telegram.",
      blockNotes: "Етапи лікування — Від консультації до коронки: що відбувається на кожному візиті. | До і після — Реальні результати пацієнтів (з їхньої згоди). | Ціни на імплантацію — Ціни на імпланти й «під ключ»: людина розуміє бюджет без дзвінка.",
      extras: "Сторінки послуг: Коли реклама запрацює, додамо окремі сторінки під кожну послугу клініки — для реклами й пошуку в Google. | Сторінка кожного лікаря | Ціни на всі послуги | Блог з порадами пацієнтам",
    },
  },
};

const build: Demo = {
  lang: "uk", settings,
  lead: { name: "Олег", projectName: "БудМайстер Груп", amount: 900, currency: "EUR", service: "Корпоративний сайт", niche: "будівництво" },
  facts: {
      niche: "будівництво", siteType: "Корпоративний сайт", languages: ["uk"], deadline: "2 тижні",
      needs: ["показати виконані об'єкти", "заявки на кошторис", "довіра для забудовників"],
      pages: [{ name: "Головна", blocks: ["Перший екран", "Послуги", "Цифри компанії", "Об'єкти", "Як працюємо", "Відгуки", "Заявка на кошторис"] }, { name: "Послуги", blocks: ["Каркас і монолітні роботи", "Покрівля", "Фасади"] }, { name: "Об'єкти", blocks: ["Галерея об'єктів"] }, { name: "Контакти", blocks: ["Карта", "Форма"] }],
      kpDraft: {
        problem: "Замовники знаходять компанію через знайомих, але не бачать її робіт онлайн", timeline: "2 тижні",
        headline: "Сайт, який показує ваші об'єкти раніше, ніж ви приїдете на зустріч", hook: "заявка на кошторис з фото об'єкта",
        concept: "Будівельник, якому довіряють з першого екрана",
        audience: "Забудовник або власник ділянки порівнює 3–4 підрядники. Йому важливо побачити реальні об'єкти, терміни і як рахується кошторис — до першого дзвінка.",
        steps: "Бачить об'єкти — фото і короткий опис кожного | Розуміє процес — від заміру до здачі, по кроках | Просить кошторис — форма з фото ділянки, заявка в Telegram",
        blockNotes: "Цифри компанії — роки роботи, кількість об'єктів, бригади — лише те, що підтвердите | Як працюємо — від заміру до здачі об'єкта, по кроках",
      },
    },
};

const beauty: Demo = {
  lang: "uk", settings,
  lead: { name: "Марина", projectName: "Салон краси «Ліля»", amount: 200, currency: "EUR", service: "Сайт-візитка", niche: "салон краси" },
  facts: {
      niche: "салон краси", siteType: "Сайт-візитка", languages: ["uk"], deadline: "1 тиждень",
      needs: ["запис на процедури", "ціни на послуги", "фото робіт майстрів"],
      pages: [{ name: "Головна", blocks: ["Перший екран", "Послуги і ціни", "Майстри", "Роботи", "Відгуки", "Контакти і запис"] }],
      kpDraft: {
        timeline: "1 тиждень", headline: "Сторінка, з якої записуються, а не лише дивляться", hook: "запис у Telegram за хвилину",
        audience: "Клієнтки знаходять салон в Instagram і хочуть одразу побачити ціни, майстрів і вільний час — без переписки в директі.",
      },
    },
};

const shop: Demo = {
  lang: "uk", settings,
  lead: { name: "Андрій", projectName: "Одяг «NORD»", amount: 1200, currency: "EUR", service: "Інтернет-магазин", niche: "одяг" },
  facts: {
      niche: "одяг", siteType: "Інтернет-магазин", languages: ["uk"], deadline: "3 тижні",
      needs: ["продажі без директу", "розмірна сітка", "оплата онлайн"],
      pages: [{ name: "Головна", blocks: ["Перший екран", "Новинки", "Категорії", "Хіти продажів", "Відгуки покупців"] }, { name: "Каталог", blocks: ["Фільтри", "Картки товарів"] }, { name: "Товар", blocks: ["Фото", "Розмірна сітка", "Опис", "Кнопка «У кошик»"] }, { name: "Кошик", blocks: ["Оформлення", "Доставка й оплата"] }],
      kpDraft: {
        problem: "Замовлення йдуть через директ, частина губиться, відповідати на «скільки коштує» забирає години", timeline: "3 тижні",
        headline: "Магазин, де покупець сам знаходить розмір і оплачує", hook: "розмірна сітка на кожному товарі",
        concept: "Від Instagram до оплати — без переписки",
        audience: "Покупці приходять з Instagram, гортають з телефона і хочуть знати розмір, ціну і доставку, не чекаючи відповіді в директі.",
        steps: "Обирає — каталог з фільтрами за розміром і кольором | Перевіряє розмір — сітка і заміри на кожному товарі | Оплачує — онлайн або при отриманні, замовлення в Telegram",
      },
    },
};

const pl: Demo = {
  lang: "pl", settings,
  lead: { name: "Tomasz", projectName: "TransBud Logistyka", amount: 1500, currency: "EUR", service: "Strona firmowa", niche: "logistyka" },
  facts: {
    niche: "logistyka", siteType: "Strona firmowa (wielojęzyczna)", languages: ["pl", "en", "uk"], deadline: "4–5 tygodni",
    needs: ["strona w 3 językach", "rekrutacja kierowców przez formularz", "prezentacja floty"],
    pages: [{ name: "Główna", blocks: ["Hero", "Usługi", "Liczby", "Flota", "Dlaczego my", "Opinie klientów", "Kontakt"] }, { name: "Usługi", blocks: ["Transport krajowy", "Transport materiałów budowlanych"] }, { name: "Flota", blocks: ["Galeria"] }, { name: "Kariera", blocks: ["Oferty pracy", "Warunki", "FAQ dla kierowców", "Formularz dla kierowców"] }, { name: "Kontakt", blocks: ["Mapa", "Formularz"] }],
    kpDraft: {
      problem: "Stara strona tylko po polsku, kierowcy z Ukrainy jej nie rozumieją", solution: "Wielojęzyczna strona firmowa z działem Kariera", timeline: "4–5 tygodni",
      headline: "Strona, która przywozi zlecenia i kierowców", hook: "3 języki: PL · EN · UA", concept: "Jedna strona — dwie publiczności",
      audience: "Klient chce szybko zobaczyć, co wozicie i jak zamówić transport. Kierowca chce wiedzieć, jakie są trasy i warunki — najlepiej w swoim języku.",
      steps: "Najpierw zaufanie — Flota, liczby i opinie klientów na pierwszym ekranie. | Potem jasność — Usługi i warunki pracy bez szukania i bez telefonu. | Od razu działanie — Zapytanie o transport lub zgłoszenie kierowcy w jeden klik.",
      feature: "Kariera dla kierowców: Oferty pracy — Trasy, auto i wynagrodzenie w jednym miejscu. | Formularz w minutę — Kierowca zostawia kontakt i kategorię prawa jazdy. | W języku kierowcy — Ten sam dział po polsku, angielsku i ukraińsku.",
      extras: "Kalkulator transportu: Gdy zapytań będzie więcej, dodamy kalkulator orientacyjnej ceny transportu — to osobna praca, wyceniamy ją po starcie. | Cena według trasy i palet | Zapytanie z gotowym wyliczeniem",
    },
  },
};

/** file name → demo */
export const KP_DEMOS: Record<string, Demo> = { "uk-stomatologia": dental, "uk-budivnytstvo": build, "uk-salon-krasy": beauty, "uk-magazyn-odyagu": shop, "pl-firma-wielojezyczna": pl };
