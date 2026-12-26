// КП v2 — the deck: structure of the «Сайт для Q Bureau» proposal, style of alphadigitalua.com (tokens from the site's code:
// #F4F5F9 page, white cards r=24, ink #0B0D17, accent #2B54FF, Inter Tight 600 headings −.02em, Onest text).
// Pure module: the editable document (KpDoc), the «AI version» built from the lead's confirmed facts, the merge that never
// overwrites the owner's edits, the editing operations and the static HTML (site page / preview / print-to-PDF / editor).
// Rules: nothing invented — facts from the lead, its confirmed AI analysis and the site's data; an empty field is not shown,
// a slide without data is not shown; the page never contains the CRM address or the lead id.
import SITE from "@/lib/kpSiteData.json";
import REVIEWS_PL from "@/lib/kpReviewsPl.json";
import { kpDeadline, kpPrice, kpSiteType, kpTitle, type KpInput, type KpLang, type KpSettings } from "@/lib/kp";
import { presetFor, presetTypeOf, siteTerm } from "@/lib/kpPresets";

// ── document ──
export const SLIDE_TYPES = ["cover", "idea", "structure", "blocks", "pages", "feature", "cases", "leads", "why", "timeline", "price", "payment", "hosting", "later", "start"] as const;
export type SlideType = (typeof SLIDE_TYPES)[number];
export const SLIDE_LABEL: Record<SlideType, string> = {
  cover: "Обкладинка", idea: "Ідея", structure: "Структура", blocks: "Блоки детально", pages: "Додаткові сторінки", feature: "Фішка ніші",
  cases: "Схожі проєкти", leads: "Заявки в Telegram", why: "Чому AlphaDigital", timeline: "Терміни", price: "Вартість", payment: "Оплата",
  hosting: "Хостинг і підтримка", later: "Далі, за потреби", start: "Старт",
};
/** k — big number / amount, l — small label under it, img / href — a case screenshot and its link, tr — a review's translation (pl КП) */
export type Item = { t: string; d: string; k?: string; l?: string; img?: string; href?: string; tr?: string };
export type SlideData = { kicker?: string; title?: string; text?: string; note?: string; big?: string; chips?: string[]; items?: Item[]; rows?: Item[]; part?: number };
export type DeckSlide = { id: string; type: SlideType; on: boolean; edited: boolean; ai: string; data: SlideData };
export type KpTheme = { kind: "alpha" | "brand"; accent: string; font: string };
export type KpDoc = { v: 2; theme: KpTheme; slides: DeckSlide[] };
export const ALPHA_ACCENT = "#2B54FF";
export const DEFAULT_THEME: KpTheme = { kind: "alpha", accent: ALPHA_ACCENT, font: "" };
/** extra context of a deck: the NBU rate on the day it was built (for «≈ X ₴») */
export type DeckCtx = { rate?: { eur: number; date: string } | null; approved?: { rating: number }[] };

// ── texts of the deck (the client's language) ──
type Dict = Record<string, string>;
const L: Record<KpLang, Dict> = {
  uk: {
    forKp: "Пропозиція для", site: "сайт", siteFor: "Сайт для", idea: "Ідея", structure: "Структура", structurePage: "Структура · сторінка", blocksOf: "блоки", g1: "Від враження до довіри", g2: "Від довіри до заявки", g3: "І ще кілька кроків",
    pages: "Структура · інші сторінки", pagesTitle: "Інші сторінки", page: "Сторінка", feature: "Фішка", cases: "Схожі проєкти", casesTitle: "Сайти, які ми вже зробили", more: "Переглянути більше проєктів",
    leads: "Заявки", leadsTitle: "Заявка прилітає в Telegram", leadsText: "Клієнт залишає ім'я й контакт, а ви одразу отримуєте повідомлення в чат. Ніякої пошти й таблиць: відповідаєте, поки людина ще зацікавлена.",
    botName: "Заявки з сайту", botSub: "бот · онлайн", newLead: "Нова заявка", fake: "Приклад повідомлення, дані вигадані.",
    why: "Чому AlphaDigital", whyTitle: "Робимо сайти, що приводять заявки", sites: "сайтів", since: "студія з", based: "на основі",
    timeline: "Терміни", upTo: "До", t1: "Перший варіант", t1d: "У день оплати показуємо стиль і перші блоки.", t2: "Весь сайт", t2d: "Усі блоки й сторінки, тексти й фото.", t3: "Заявки", t3d: "Підключаємо Telegram і перевіряємо.", t4: "Запуск", t4d: "Правки, здача, сайт у мережі.", tNote: "Відлік іде від передоплати й матеріалів",
    price: "Вартість", priceSub: "за сайт під ключ, разом", incLeads: "Заявки в Telegram", incMobile: "Зручно з телефона", incSeo: "SEO-база: структура, мета-теги, карта сайту", incLaunch: "Запуск за", incLangs: "Мови", more1: "ще", homePage: "Головна", pagesLabel: "Сторінки",
    payment: "Оплата", payTitle: "Чотири кроки", pre: "Передоплата", preT: "Старт", preD: "за курсом НБУ на", preD2: "оплата — за курсом на день оплати.", show: "Показ", showT: "Перший варіант", showD: "Показуємо перші блоки сайту, ви бачите стиль.",
    half: "Половина", halfT: "До роботи", halfD: "З урахуванням 50 € передоплати: доплата", half2: "Друга половина", half2T: "Після здачі", half2D: "Робимо все, ви приймаєте сайт і оплачуєте решту.", halfPct: "50% мінус 50 € передоплати.", half2Pct: "50% після здачі сайту.",
    noHidden: "без прихованих доплат", mono: "Можна «Покупкою частинами» від monobank.",
    hosting: "Хостинг і підтримка", perMonth: "на місяць: хостинг і підтримка в одному пакеті, ми беремо все на себе.", later: "Далі, за потреби", notIncluded: "Не входить у",
    start: "Старт", startTitle: "Починаємо з 50 €", firstVar: "перший варіант — у день оплати", payDay: "день оплати", launchUpTo: "запуск до",
    discuss: "Обговорити", call: "Подзвонити", name: "Ім'я", phone: "Телефон", sent: "Дякуємо! Зв'яжемося найближчим часом.", err: "Не вдалося надіслати — подзвоніть нам, будь ласка.", slide: "Слайд",
  },
  ru: {
    forKp: "Предложение для", site: "сайт", siteFor: "Сайт для", idea: "Идея", structure: "Структура", structurePage: "Структура · страница", blocksOf: "блоки", g1: "От впечатления к доверию", g2: "От доверия к заявке", g3: "И ещё несколько шагов",
    pages: "Структура · другие страницы", pagesTitle: "Другие страницы", page: "Страница", feature: "Фишка", cases: "Похожие проекты", casesTitle: "Сайты, которые мы уже сделали", more: "Посмотреть больше проектов",
    leads: "Заявки", leadsTitle: "Заявка прилетает в Telegram", leadsText: "Клиент оставляет имя и контакт, а вы сразу получаете сообщение в чат. Никакой почты и таблиц: отвечаете, пока человек ещё заинтересован.",
    botName: "Заявки с сайта", botSub: "бот · онлайн", newLead: "Новая заявка", fake: "Пример сообщения, данные вымышлены.",
    why: "Почему AlphaDigital", whyTitle: "Делаем сайты, которые приводят заявки", sites: "сайтов", since: "студия с", based: "на основе",
    timeline: "Сроки", upTo: "До", t1: "Первый вариант", t1d: "В день оплаты показываем стиль и первые блоки.", t2: "Весь сайт", t2d: "Все блоки и страницы, тексты и фото.", t3: "Заявки", t3d: "Подключаем Telegram и проверяем.", t4: "Запуск", t4d: "Правки, сдача, сайт в сети.", tNote: "Отсчёт идёт от предоплаты и материалов",
    price: "Стоимость", priceSub: "за сайт под ключ, всё вместе", incLeads: "Заявки в Telegram", incMobile: "Удобно с телефона", incSeo: "SEO-база: структура, мета-теги, карта сайта", incLaunch: "Запуск за", incLangs: "Языки", more1: "ещё", homePage: "Главная", pagesLabel: "Страницы",
    payment: "Оплата", payTitle: "Четыре шага", pre: "Предоплата", preT: "Старт", preD: "по курсу НБУ на", preD2: "оплата — по курсу на день оплаты.", show: "Показ", showT: "Первый вариант", showD: "Показываем первые блоки сайта, вы видите стиль.",
    half: "Половина", halfT: "До работы", halfD: "С учётом 50 € предоплаты: доплата", half2: "Вторая половина", half2T: "После сдачи", half2D: "Делаем всё, вы принимаете сайт и оплачиваете остаток.", halfPct: "50% минус 50 € предоплаты.", half2Pct: "50% после сдачи сайта.",
    noHidden: "без скрытых доплат", mono: "Можно «Покупкой частями» от monobank.",
    hosting: "Хостинг и поддержка", perMonth: "в месяц: хостинг и поддержка в одном пакете, мы берём всё на себя.", later: "Дальше, по необходимости", notIncluded: "Не входит в",
    start: "Старт", startTitle: "Начинаем с 50 €", firstVar: "первый вариант — в день оплаты", payDay: "день оплаты", launchUpTo: "запуск до",
    discuss: "Обсудить", call: "Позвонить", name: "Имя", phone: "Телефон", sent: "Спасибо! Свяжемся в ближайшее время.", err: "Не удалось отправить — позвоните нам, пожалуйста.", slide: "Слайд",
  },
  pl: {
    forKp: "Oferta dla", site: "strona", siteFor: "Strona dla", idea: "Pomysł", structure: "Struktura", structurePage: "Struktura · strona", blocksOf: "bloki", g1: "Od wrażenia do zaufania", g2: "Od zaufania do zapytania", g3: "I jeszcze kilka kroków",
    pages: "Struktura · pozostałe strony", pagesTitle: "Pozostałe strony", page: "Strona", feature: "Wyróżnik", cases: "Podobne projekty", casesTitle: "Strony, które już zrobiliśmy", more: "Zobacz więcej projektów",
    leads: "Zapytania", leadsTitle: "Zapytanie trafia na Telegram", leadsText: "Klient zostawia imię i kontakt, a Ty od razu dostajesz wiadomość na czacie. Bez maili i tabel: odpowiadasz, póki klient jest jeszcze zainteresowany.",
    botName: "Zapytania ze strony", botSub: "bot · online", newLead: "Nowe zapytanie", fake: "Przykładowa wiadomość, dane zmyślone.",
    why: "Dlaczego AlphaDigital", whyTitle: "Robimy strony, które przynoszą zapytania", sites: "stron", since: "studio od", based: "na podstawie",
    timeline: "Terminy", upTo: "Do", t1: "Pierwsza wersja", t1d: "W dniu płatności pokazujemy styl i pierwsze bloki.", t2: "Cała strona", t2d: "Wszystkie bloki i podstrony, teksty i zdjęcia.", t3: "Zapytania", t3d: "Podłączamy Telegram i sprawdzamy.", t4: "Start", t4d: "Poprawki, odbiór, strona w sieci.", tNote: "Odliczanie od przedpłaty i materiałów",
    price: "Cena", priceSub: "za stronę pod klucz, łącznie", incLeads: "Zapytania na Telegram", incMobile: "Wygodna na telefonie", incSeo: "Podstawy SEO: struktura, meta tagi, mapa strony", incLaunch: "Start w ciągu", incLangs: "Języki", more1: "jeszcze", homePage: "Strona główna", pagesLabel: "Podstrony",
    payment: "Płatność", payTitle: "Cztery kroki", pre: "Przedpłata", preT: "Start", preD: "po kursie NBU z", preD2: "płatność — po kursie z dnia płatności.", show: "Pokaz", showT: "Pierwsza wersja", showD: "Pokazujemy pierwsze bloki strony, widzisz styl.",
    half: "Połowa", halfT: "Przed pracą", halfD: "Po odliczeniu 50 € przedpłaty: dopłata", half2: "Druga połowa", half2T: "Po odbiorze", half2D: "Robimy wszystko, odbierasz stronę i płacisz resztę.", halfPct: "50% minus 50 € przedpłaty.", half2Pct: "50% po odbiorze strony.",
    noHidden: "bez ukrytych dopłat", mono: "Możliwe raty monobank.",
    hosting: "Hosting i wsparcie", perMonth: "miesięcznie: hosting i wsparcie w jednym pakiecie, bierzemy wszystko na siebie.", later: "Dalej, w razie potrzeby", notIncluded: "Nie wchodzi w cenę",
    start: "Start", startTitle: "Zaczynamy od 50 €", firstVar: "pierwsza wersja — w dniu płatności", payDay: "dzień płatności", launchUpTo: "start do",
    discuss: "Omówić", call: "Zadzwoń", name: "Imię", phone: "Telefon", sent: "Dziękujemy! Skontaktujemy się wkrótce.", err: "Nie udało się wysłać — prosimy zadzwonić.", slide: "Slajd",
  },
  en: {
    forKp: "Proposal for", site: "website", siteFor: "Website for", idea: "Idea", structure: "Structure", structurePage: "Structure · page", blocksOf: "blocks", g1: "From impression to trust", g2: "From trust to enquiry", g3: "And a few more steps",
    pages: "Structure · other pages", pagesTitle: "Other pages", page: "Page", feature: "Highlight", cases: "Similar projects", casesTitle: "Websites we have already built", more: "See more projects",
    leads: "Enquiries", leadsTitle: "Enquiries land in Telegram", leadsText: "A visitor leaves a name and a contact, and you get a chat message right away. No e-mail, no spreadsheets: you reply while they are still interested.",
    botName: "Website enquiries", botSub: "bot · online", newLead: "New enquiry", fake: "Sample message, the data is made up.",
    why: "Why AlphaDigital", whyTitle: "We build websites that bring enquiries", sites: "websites", since: "studio since", based: "based on",
    timeline: "Timeline", upTo: "Up to", t1: "First version", t1d: "On the payment day we show the style and the first blocks.", t2: "Whole site", t2d: "All blocks and pages, texts and photos.", t3: "Enquiries", t3d: "We connect Telegram and test it.", t4: "Launch", t4d: "Revisions, handover, the site goes live.", tNote: "The countdown starts with the prepayment and materials",
    price: "Price", priceSub: "for a turnkey website, all in", incLeads: "Enquiries in Telegram", incMobile: "Easy to use on phones", incSeo: "SEO basics: structure, meta tags, sitemap", incLaunch: "Launch in", incLangs: "Languages", more1: "more", homePage: "Home", pagesLabel: "Pages",
    payment: "Payment", payTitle: "Four steps", pre: "Prepayment", preT: "Start", preD: "at the NBU rate of", preD2: "paid at the rate of the payment day.", show: "Preview", showT: "First version", showD: "We show the first blocks, you see the style.",
    half: "Half", halfT: "Before work", halfD: "Minus the €50 prepayment: you pay", half2: "Second half", half2T: "After handover", half2D: "We finish everything, you accept the site and pay the rest.", halfPct: "50% minus the €50 prepayment.", half2Pct: "50% after handover.",
    noHidden: "no hidden extras", mono: "monobank instalments are possible.",
    hosting: "Hosting and support", perMonth: "per month: hosting and support in one package, we take care of everything.", later: "Later, if needed", notIncluded: "Not included in",
    start: "Start", startTitle: "We start with €50", firstVar: "first version — on the payment day", payDay: "payment day", launchUpTo: "launch within",
    discuss: "Discuss", call: "Call", name: "Name", phone: "Phone", sent: "Thank you! We'll get in touch soon.", err: "Could not send — please call us.", slide: "Slide",
  },
};
const LOCALE: Record<KpLang, string> = { uk: "uk-UA", ru: "ru-RU", pl: "pl-PL", en: "en-GB" };
const LANG_SHORT: Record<string, string> = { uk: "UA", ru: "RU", pl: "PL", en: "EN", de: "DE", cs: "CZ", sk: "SK" };
const LANG_NAME: Record<string, string> = { uk: "Українська", ru: "Русский", pl: "Polski", en: "English", de: "Deutsch" };

/** 1 / few / many: «1 день, 2 дні, 5 днів»; «1 dzień, 2 dni, 5 dni» */
// «на основі N відгуків» — як у блоці відгуків на сайті
const BASED_N: Record<KpLang, [string, string, string]> = { uk: ["відгуку", "відгуків", "відгуків"], ru: ["отзыва", "отзывов", "отзывов"], pl: ["opinii", "opinii", "opinii"], en: ["review", "reviews", "reviews"] };
function plural(lang: KpLang, n: number, forms: Record<KpLang, [string, string, string]>) {
  const [one, few, many] = forms[lang];
  if (lang === "en") return n === 1 ? one : many;
  const m10 = n % 10, m100 = n % 100;
  if (lang === "pl") return n === 1 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
}
const DAYS: Record<KpLang, [string, string, string]> = { uk: ["день", "дні", "днів"], ru: ["день", "дня", "дней"], pl: ["dzień", "dni", "dni"], en: ["day", "days", "days"] };
const BLOCKS: Record<KpLang, [string, string, string]> = { uk: ["блок", "блоки", "блоків"], ru: ["блок", "блока", "блоков"], pl: ["blok", "bloki", "bloków"], en: ["block", "blocks", "blocks"] };
const PAGES_MORE: Record<KpLang, [string, string, string]> = { uk: ["сторінка", "сторінки", "сторінок"], ru: ["страница", "страницы", "страниц"], pl: ["strona", "strony", "stron"], en: ["page", "pages", "pages"] };
/** «до 21 дня», «до 7 днів», «do 21 dni», «up to 21 days» */
function daysGen(lang: KpLang, n: number) {
  if (lang === "en") return `${n} ${n === 1 ? "day" : "days"}`;
  if (lang === "pl") return `${n} ${n === 1 ? "dnia" : "dni"}`;
  const one = n % 10 === 1 && n % 100 !== 11;
  return `${n} ${lang === "uk" ? (one ? "дня" : "днів") : one ? "дня" : "дней"}`;
}
const UNIT_RANGE: Record<KpLang, string> = { uk: "дні", ru: "дни", pl: "dni", en: "days" };
const UNIT_DAY: Record<KpLang, string> = { uk: "день", ru: "день", pl: "dzień", en: "day" };

// ── standard block descriptions (our wording of what a block is for — not facts about the client) ──
const BLOCK_NOTES: [RegExp, Record<KpLang, string>][] = [
  [/перш\w* екран|офер|hero|перший|first screen|pierwszy ekran|главн\w* экран|первый экран/i, { uk: "Хто ви, що пропонуєте і кнопка заявки — за перші секунди.", ru: "Кто вы, что предлагаете и кнопка заявки — за первые секунды.", pl: "Kim jesteś, co oferujesz i przycisk zapytania — w pierwszych sekundach.", en: "Who you are, what you offer and the enquiry button — in the first seconds." }],
  [/цін|прайс|price|cennik|ceny|цен/i, { uk: "Ціни одразу на сайті: людина розуміє бюджет без дзвінка.", ru: "Цены сразу на сайте: человек понимает бюджет без звонка.", pl: "Ceny od razu na stronie: klient zna budżet bez dzwonienia.", en: "Prices right on the site: people see the budget without a call." }],
  [/лікар|команд|спеціаліст|doctor|team|zesp[oó]ł|lekarz|врач|команд/i, { uk: "Обличчя людей, яким довіряють: фото, досвід, підхід.", ru: "Лица людей, которым доверяют: фото, опыт, подход.", pl: "Twarze ludzi, którym się ufa: zdjęcia, doświadczenie, podejście.", en: "The faces people trust: photos, experience, approach." }],
  [/відгук|review|opini|отзыв/i, { uk: "Слова клієнтів своїми словами: найсильніший аргумент.", ru: "Слова клиентов своими словами: самый сильный аргумент.", pl: "Słowa klientów ich własnymi słowami: najmocniejszy argument.", en: "Clients in their own words: the strongest argument." }],
  [/форм|запис|заявк|контакт|form|contact|kontakt|booking|rezerwac|запис/i, { uk: "Заявка в один дотик — одразу у ваш Telegram.", ru: "Заявка в одно касание — сразу в ваш Telegram.", pl: "Zapytanie jednym dotknięciem — od razu na Twój Telegram.", en: "An enquiry in one tap — straight to your Telegram." }],
  [/послуг|услуг|service|usług/i, { uk: "Що ви робите — коротко і зрозуміло, кожна послуга з кнопкою.", ru: "Что вы делаете — коротко и понятно, каждая услуга с кнопкой.", pl: "Co robisz — krótko i jasno, każda usługa z przyciskiem.", en: "What you do — short and clear, every service with a button." }],
  [/портфол|робот|кейс|галере|фото|project|realizac|galer|portfolio|работ/i, { uk: "Реальні фото робіт: краще за будь-які слова.", ru: "Реальные фото работ: лучше любых слов.", pl: "Prawdziwe zdjęcia realizacji: lepsze niż słowa.", en: "Real photos of the work: better than any words." }],
  [/faq|питан|pytani|вопрос/i, { uk: "Відповіді на часті питання — без зайвого листування.", ru: "Ответы на частые вопросы — без лишней переписки.", pl: "Odpowiedzi na częste pytania — bez zbędnej korespondencji.", en: "Answers to common questions — no back-and-forth." }],
  [/карт|map|mapa|адрес/i, { uk: "Адреса й карта: як вас знайти.", ru: "Адрес и карта: как вас найти.", pl: "Adres i mapa: jak do Ciebie trafić.", en: "Address and map: how to find you." }],
  [/переваг|чому ми|advantage|dlaczego|zalet|преимущ|почему мы/i, { uk: "Чому обирають вас: коротко, з фактами.", ru: "Почему выбирают вас: коротко, с фактами.", pl: "Dlaczego wybierają właśnie Ciebie: krótko, z faktami.", en: "Why people choose you: short, with facts." }],
  [/цифр|liczb|number|stats|статист/i, { uk: "Цифри, що говорять самі: роки, клієнти, проєкти.", ru: "Цифры, которые говорят сами: годы, клиенты, проекты.", pl: "Liczby, które mówią same za siebie: lata, klienci, projekty.", en: "Numbers that speak for themselves: years, clients, projects." }],
  [/флот|автопарк|fleet|flot/i, { uk: "Ваш автопарк: що возите і якими машинами.", ru: "Ваш автопарк: что возите и на каких машинах.", pl: "Twoja flota: co wozisz i jakimi autami.", en: "Your fleet: what you carry and with which vehicles." }],
  [/кар'?єр|ваканс|career|karier|ofert\w* pracy|oferty/i, { uk: "Вакансії й умови: людям легко відгукнутися.", ru: "Вакансии и условия: людям легко откликнуться.", pl: "Oferty i warunki: łatwo aplikować.", en: "Openings and terms: easy to apply." }],
  [/про нас|about|o nas|о нас/i, { uk: "Хто ви і чому вам можна довіряти.", ru: "Кто вы и почему вам можно доверять.", pl: "Kim jesteś i dlaczego można Ci zaufać.", en: "Who you are and why people can trust you." }],
  [/новинк|new arrival|nowości|новинки/i, { uk: "Що з'явилося нового: людина повертається, щоб подивитися.", ru: "Что появилось нового: человек возвращается, чтобы посмотреть.", pl: "Co nowego: klient wraca, żeby zobaczyć.", en: "What's new: people come back to look." }],
  [/хіт|бестсел|bestsel|popularn|хит/i, { uk: "Те, що купують найчастіше: вибір без довгих роздумів.", ru: "То, что покупают чаще всего: выбор без долгих раздумий.", pl: "To, co kupują najczęściej: wybór bez długiego namysłu.", en: "What people buy most: an easy choice." }],
  [/категор|kategori|categor/i, { uk: "Головні розділи магазину: до потрібного товару — в один дотик.", ru: "Главные разделы магазина: к нужному товару — в одно касание.", pl: "Główne działy sklepu: do produktu jednym dotknięciem.", en: "The main sections: one tap to the right product." }],
  [/фільтр|filtr|filter|фильтр/i, { uk: "Фільтри за ціною, розміром і кольором: менше гортання.", ru: "Фильтры по цене, размеру и цвету: меньше листания.", pl: "Filtry według ceny, rozmiaru i koloru: mniej przewijania.", en: "Filters by price, size and colour: less scrolling." }],
  [/каталог|catalog|katalog/i, { uk: "Усі товари з фото й цінами, зручно з телефона.", ru: "Все товары с фото и ценами, удобно с телефона.", pl: "Wszystkie produkty ze zdjęciami i cenami, wygodnie na telefonie.", en: "All products with photos and prices, easy on a phone." }],
  [/картк\w* товар|product card|karta produktu|карточк\w* товар/i, { uk: "Фото, ціна, опис і кнопка «У кошик» — усе, щоб вирішити.", ru: "Фото, цена, описание и кнопка «В корзину» — всё, чтобы решить.", pl: "Zdjęcia, cena, opis i przycisk „Do koszyka” — wszystko, by zdecydować.", en: "Photos, price, description and «Add to cart»." }],
  [/розмір|size|rozmiar|размер/i, { uk: "Розмірна сітка й заміри: менше повернень і питань.", ru: "Размерная сетка и замеры: меньше возвратов и вопросов.", pl: "Tabela rozmiarów i wymiary: mniej zwrotów i pytań.", en: "Size chart and measurements: fewer returns and questions." }],
  [/кошик|cart|koszyk|корзин|оформлен|checkout|zamówieni/i, { uk: "Кілька полів і вибір доставки — замовлення за хвилину.", ru: "Несколько полей и выбор доставки — заказ за минуту.", pl: "Kilka pól i wybór dostawy — zamówienie w minutę.", en: "A few fields and delivery choice — ordered in a minute." }],
  [/доставк|оплат|delivery|dostaw|płatn|payment/i, { uk: "Умови доставки й оплати простими словами.", ru: "Условия доставки и оплаты простыми словами.", pl: "Warunki dostawy i płatności prostym językiem.", en: "Delivery and payment terms in plain words." }],
  [/об'?єкт|obiekt|объект/i, { uk: "Виконані об'єкти з фото: що, де і за який час.", ru: "Выполненные объекты с фото: что, где и за какое время.", pl: "Zrealizowane obiekty ze zdjęciami: co, gdzie i w jakim czasie.", en: "Finished projects with photos: what, where, how long." }],
  [/майстр|master|stylist|mistrz/i, { uk: "Майстри з фото і досвідом: до кого записатися.", ru: "Мастера с фото и опытом: к кому записаться.", pl: "Specjaliści ze zdjęciem i doświadczeniem: do kogo się zapisać.", en: "Specialists with photo and experience: who to book." }],
  [/як працюємо|jak pracujemy|как работаем|how we work|етап/i, { uk: "Від першого дзвінка до результату — по кроках.", ru: "От первого звонка до результата — по шагам.", pl: "Od pierwszego telefonu do efektu — krok po kroku.", en: "From the first call to the result, step by step." }],
  [/процес|як це|process|jak to|как это/i, { uk: "Прості кроки: від заявки до результату.", ru: "Простые шаги: от заявки до результата.", pl: "Proste kroki: od zapytania do efektu.", en: "Simple steps: from enquiry to result." }],
];
// a shop shows products, not «works»: the photo block of a shop speaks of the goods
const SHOP_PHOTO: Record<KpLang, string> = { uk: "Фото товару з усіх боків: покупець бачить, що отримає.", ru: "Фото товара со всех сторон: покупатель видит, что получит.", pl: "Zdjęcia produktu z każdej strony: klient widzi, co dostanie.", en: "Product photos from every side: buyers see what they get." };
export function blockNote(name: string, lang: KpLang, shop = false): string {
  const hit = BLOCK_NOTES.find(([re]) => re.test(name));
  if (shop && hit && /фото|photo|zdj|galer|галере/i.test(name) && /робіт|работ|realizac|the work/i.test(hit[1][lang])) return SHOP_PHOTO[lang];
  return hit?.[1][lang] ?? "";
}

// ── client text: no jargon, no notes meant for us, full sentences ──
/** block names the client would not understand → the words of the site */
const JARGON: [RegExp, Record<KpLang, string>][] = [
  [/^hero(\s*(block|блок|sekcja|section|екран|screen))?$/i, { uk: "Перший екран", ru: "Первый экран", pl: "Pierwszy ekran", en: "First screen" }],
  [/^(cta|call to action)(\s*(block|блок|sekcja))?$/i, { uk: "Кнопка заявки", ru: "Кнопка заявки", pl: "Przycisk zapytania", en: "Enquiry button" }],
  [/^footer$/i, { uk: "Контакти внизу сторінки", ru: "Контакты внизу страницы", pl: "Stopka z kontaktami", en: "Footer with contacts" }],
  [/^header$/i, { uk: "Шапка сайту", ru: "Шапка сайта", pl: "Nagłówek strony", en: "Site header" }],
  [/^usp$/i, { uk: "Переваги", ru: "Преимущества", pl: "Zalety", en: "Advantages" }],
  [/^lead ?magnet$/i, { uk: "Подарунок за заявку", ru: "Подарок за заявку", pl: "Prezent za zapytanie", en: "A gift for an enquiry" }],
];
const JARGON_INLINE: [RegExp, Record<KpLang, string>][] = [
  [/\bhero\b/gi, { uk: "перший екран", ru: "первый экран", pl: "pierwszy ekran", en: "first screen" }],
  [/\bCTA\b/g, { uk: "кнопка заявки", ru: "кнопка заявки", pl: "przycisk zapytania", en: "enquiry button" }],
  [/\bfooter\b/gi, { uk: "низ сторінки", ru: "низ страницы", pl: "stopka", en: "footer" }],
];
const FAQ: Record<KpLang, string> = { uk: "Часті питання", ru: "Частые вопросы", pl: "Częste pytania", en: "FAQ" };
/** a block / page name in the client's words: «Hero» → «Перший екран», «FAQ dla kierowców» → «Częste pytania dla kierowców» */
export function clientName(name: string, lang: KpLang): string {
  const v = fixSpacing(name.trim());
  const j = JARGON.find(([re]) => re.test(v));
  if (j) return j[1][lang];
  if (lang !== "en" && /^faq\b/i.test(v)) return v.replace(/^faq\b/i, FAQ[lang]);
  return v;
}
/** notes meant for us («лише те, що підтвердите», «уточнити») — never in the client's text */
const INTERNAL_TAIL = /\s*[—–-]?\s*\(?\s*(?:лише|тільки|только|tylko|only)\s+(?:те|то|to|what)[,\s]+(?:що|что|co|you)\s+(?:підтвердите|підтвердить клієнт|подтвердите|potwierdzisz|potwierdzicie|confirm)\s*\)?\s*[.!]?$/i;
const INTERNAL_BITS = /\s*\((?:уточнити|уточнить|do ustalenia|tbd|todo|перевірити|проверить)[^)]*\)|\s*[—–-]\s*(?:уточнити|уточнить|do ustalenia|tbd|todo)\b.*$/gi;
const REAL: Record<KpLang, string> = { uk: "Ваші реальні", ru: "Ваши реальные", pl: "Twoje prawdziwe", en: "Your real" };
/** spaces: «транспорту:Gdy» → «транспорту: Gdy», «Сайт,після» → «Сайт, після», double spaces → one */
export function fixSpacing(s: string): string {
  return s.replace(/([,;:!?])(?=[\p{L}«„"(])/gu, "$1 ").replace(/(\p{Ll}{2})\.(?=\p{Lu}\p{Ll})/gu, "$1. ").replace(/[ \t]{2,}/g, " ").trim();
}
/** a description as the client reads it: no internal notes, no jargon, a full sentence */
export function clientSentence(s: string, lang: KpLang, name = ""): string {
  let v = fixSpacing(s);
  if (!v) return "";
  if (INTERNAL_TAIL.test(v)) {
    v = v.replace(INTERNAL_TAIL, "").trim();
    // «Цифри компанії — роки роботи, кількість об'єктів, бригади» → «Ваші реальні цифри: роки роботи, кількість об'єктів, бригади»
    const m = /^([^—–:]{2,40}?)(?:\s+(?:компанії|компании|firmy|of the company))?\s*[—–:]\s*(.+)$/u.exec(v);
    const nm = name.replace(/\s+(?:компанії|компании|firmy|of the company)$/iu, "").trim();
    v = m ? `${REAL[lang]} ${m[1].toLocaleLowerCase(LOCALE[lang])}: ${m[2]}` : nm ? `${REAL[lang]} ${nm.toLocaleLowerCase(LOCALE[lang])}: ${v}` : `${REAL[lang]} ${v.charAt(0).toLocaleLowerCase(LOCALE[lang])}${v.slice(1)}`;
  }
  v = v.replace(INTERNAL_BITS, "").trim();
  for (const [re, w] of JARGON_INLINE) v = v.replace(re, w[lang]);
  v = v.replace(/[\s,;:—–-]+$/u, "");
  if (!v) return "";
  v = v.charAt(0).toLocaleUpperCase(LOCALE[lang]) + v.slice(1);
  return /[.!?…»"”)]$/.test(v) ? v : `${v}.`;
}

// ── the Telegram mock-up of an enquiry, per niche (made-up data, labelled as such) ──
type Mock = { service: Record<KpLang, string>; comment: Record<KpLang, string> };
const MOCKS: [RegExp, Mock][] = [
  [/стомат|дент|dental|stomat|зуб|клінік|clinic|klinik|медиц|medic/i, { service: { uk: "Консультація з імплантації", ru: "Консультация по имплантации", pl: "Konsultacja implantologiczna", en: "Implant consultation" }, comment: { uk: "Зручно в суботу зранку", ru: "Удобно в субботу утром", pl: "Pasuje sobota rano", en: "Saturday morning works" } }],
  [/будів|ремонт|construct|budow|remont|строит/i, { service: { uk: "Ремонт квартири під ключ", ru: "Ремонт квартиры под ключ", pl: "Remont mieszkania pod klucz", en: "Turnkey flat renovation" }, comment: { uk: "Квартира 54 м², хочу кошторис", ru: "Квартира 54 м², нужна смета", pl: "Mieszkanie 54 m², proszę o wycenę", en: "54 m² flat, need an estimate" } }],
  [/салон|б'?юті|beauty|krasy|uroda|космет|kosmet/i, { service: { uk: "Манікюр з покриттям", ru: "Маникюр с покрытием", pl: "Manicure hybrydowy", en: "Gel manicure" }, comment: { uk: "П'ятниця після 18:00", ru: "Пятница после 18:00", pl: "Piątek po 18:00", en: "Friday after 6 pm" } }],
  [/автошкол|driving|nauka jazdy|prawo jazdy/i, { service: { uk: "Курс категорії B", ru: "Курс категории B", pl: "Kurs kat. B", en: "Category B course" }, comment: { uk: "Хочу почати в лютому", ru: "Хочу начать в феврале", pl: "Chcę zacząć w lutym", en: "Want to start in February" } }],
  [/логіст|логист|перевез|transport|logist|вантаж/i, { service: { uk: "Перевезення 20 палет", ru: "Перевозка 20 паллет", pl: "Transport 20 palet", en: "Transport of 20 pallets" }, comment: { uk: "Київ → Львів, наступного тижня", ru: "Киев → Львов, на следующей неделе", pl: "Poznań → Wrocław, w przyszłym tygodniu", en: "Next week, two drop-offs" } }],
  [/нерухом|недвиж|real estate|nieruchom|квартир/i, { service: { uk: "Перегляд 2-кімнатної квартири", ru: "Просмотр 2-комнатной квартиры", pl: "Oglądanie mieszkania 2-pokojowego", en: "Viewing a 2-bedroom flat" }, comment: { uk: "Цікавить розстрочка", ru: "Интересует рассрочка", pl: "Interesują mnie raty", en: "Interested in instalments" } }],
  [/ресторан|кафе|restaur|kawiar|cafe/i, { service: { uk: "Бронювання столика на 4", ru: "Бронь столика на 4", pl: "Rezerwacja stolika dla 4 osób", en: "Table for 4" }, comment: { uk: "Субота, 19:00", ru: "Суббота, 19:00", pl: "Sobota, 19:00", en: "Saturday, 7 pm" } }],
  [/подорож|тур|travel|podróż|wycieczk|путешеств/i, { service: { uk: "Тур на двох", ru: "Тур на двоих", pl: "Wycieczka dla dwojga", en: "Trip for two" }, comment: { uk: "Їду з подругою", ru: "Еду с подругой", pl: "Jadę z przyjaciółką", en: "Travelling with a friend" } }],
];
const MOCK_GENERIC: Mock = { service: { uk: "Консультація", ru: "Консультация", pl: "Konsultacja", en: "Consultation" }, comment: { uk: "Передзвоніть після 17:00", ru: "Перезвоните после 17:00", pl: "Proszę oddzwonić po 17:00", en: "Please call back after 5 pm" } };
const MOCK_LABELS: Record<KpLang, [string, string, string, string]> = { uk: ["Послуга", "Ім'я", "Телефон", "Коментар"], ru: ["Услуга", "Имя", "Телефон", "Комментарий"], pl: ["Usługa", "Imię", "Telefon", "Komentarz"], en: ["Service", "Name", "Phone", "Comment"] };
// the enquiry mock-up follows the site type: a shop gets an order, a salon / clinic a booking
const ORDER: Record<KpLang, { head: string; item: string; size: string; qty: string; delivery: string; L: [string, string, string, string, string] }> = {
  uk: { head: "Нове замовлення", item: "Пальто вовняне, графіт", size: "M", qty: "2 шт.", delivery: "Нова пошта, Львів, відділення 12", L: ["Товар", "Розмір", "Кількість", "Доставка", "Телефон"] },
  ru: { head: "Новый заказ", item: "Пальто шерстяное, графит", size: "M", qty: "2 шт.", delivery: "Новая почта, Львов, отделение 12", L: ["Товар", "Размер", "Количество", "Доставка", "Телефон"] },
  pl: { head: "Nowe zamówienie", item: "Płaszcz wełniany, grafit", size: "M", qty: "2 szt.", delivery: "InPost, paczkomat", L: ["Produkt", "Rozmiar", "Ilość", "Dostawa", "Telefon"] },
  en: { head: "New order", item: "Wool coat, graphite", size: "M", qty: "2 pcs", delivery: "Next-day courier", L: ["Product", "Size", "Quantity", "Delivery", "Phone"] },
};
const BOOKING: Record<KpLang, { head: string; time: string; L: [string, string] }> = {
  uk: { head: "Новий запис", time: "Пт, 18:30", L: ["Послуга", "Час"] }, ru: { head: "Новая запись", time: "Пт, 18:30", L: ["Услуга", "Время"] },
  pl: { head: "Nowa rezerwacja", time: "Pt, 18:30", L: ["Usługa", "Termin"] }, en: { head: "New booking", time: "Fri, 6:30 pm", L: ["Service", "Time"] },
};
const BOOKED = /салон|б'?юті|beauty|krasy|uroda|космет|kosmet|манік|manicur|перукар|barber|фризjer|fryzj|стомат|дент|dental|stomat|клінік|clinic|klinik|медиц|medic|масаж|masaż|spa/i;
const CLOTHES = /одяг|одежд|cloth|odzie|взутт|обув|obuw|fashion|мода/i;
const MOCK_PERSON: Record<KpLang, [string, string]> = { uk: ["Олена", "+380 67 000 00 00"], ru: ["Елена", "+380 67 000 00 00"], pl: ["Anna", "+48 500 000 000"], en: ["Emma", "+44 7700 900000"] };

const HOSTING_ITEMS: Record<KpLang, Item[]> = {
  uk: [{ t: "Хостинг уже входить", d: "Окремо шукати й оплачувати нічого не треба." }, { t: "Стежимо за сайтом самі", d: "Він працює й відкривається швидко." }, { t: "Проблеми вирішуємо ми", d: "Збої та помилки лежать на нас." }, { t: "Технічні оновлення", d: "Сайт не старіє й не ламається." }, { t: "Дрібні правки", d: "Тексти, фото, ціни — на зв'язку." }],
  ru: [{ t: "Хостинг уже входит", d: "Отдельно искать и оплачивать ничего не нужно." }, { t: "Следим за сайтом сами", d: "Он работает и открывается быстро." }, { t: "Проблемы решаем мы", d: "Сбои и ошибки — на нас." }, { t: "Технические обновления", d: "Сайт не стареет и не ломается." }, { t: "Мелкие правки", d: "Тексты, фото, цены — на связи." }],
  pl: [{ t: "Hosting w cenie", d: "Nie trzeba niczego szukać ani osobno opłacać." }, { t: "Pilnujemy strony sami", d: "Działa i szybko się otwiera." }, { t: "Problemy rozwiązujemy my", d: "Awarie i błędy są po naszej stronie." }, { t: "Aktualizacje techniczne", d: "Strona się nie starzeje i nie psuje." }, { t: "Drobne poprawki", d: "Teksty, zdjęcia, ceny — jesteśmy w kontakcie." }],
  en: [{ t: "Hosting included", d: "Nothing to find or pay for separately." }, { t: "We watch the site", d: "It stays up and loads fast." }, { t: "We fix problems", d: "Outages and bugs are on us." }, { t: "Technical updates", d: "The site does not age or break." }, { t: "Small edits", d: "Texts, photos, prices — just message us." }],
};

// ── helpers on facts ──
const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");
/** «a — b | c — d» → items */
export function parseItems(s: unknown): Item[] {
  return clean(s).split(/\s*\|\s*/).map((p) => p.trim()).filter(Boolean).slice(0, 24).map((p) => {
    const m = /^(.+?)\s+[—–-]\s+(.+)$/.exec(p);
    return m ? { t: m[1].trim(), d: m[2].trim() } : { t: p, d: "" };
  });
}
/** «Title: text | a — b | c» → head + items (the first part before «:» is the title) */
export function parseHeaded(s: unknown): { title: string; text: string; items: Item[] } {
  const parts = clean(s).split(/\s*\|\s*/).filter(Boolean);
  if (!parts.length) return { title: "", text: "", items: [] };
  const m = /^([^:]{2,80}):\s*(.*)$/.exec(parts[0]);
  // «Title: a — b | c — d» — the part after the title is the first item, not a paragraph
  if (m && /^.{1,40}\s[—–]\s/.test(m[2])) return { title: m[1].trim(), text: "", items: parseItems([m[2], ...parts.slice(1)].join(" | ")) };
  if (m) return { title: m[1].trim(), text: m[2].trim(), items: parseItems(parts.slice(1).join(" | ")) };
  return { title: "", text: "", items: parseItems(parts.join(" | ")) };
}
/** «3 тижні», «до 7 днів», «4–5 tygodni», «2 weeks», «1 місяць» → days (the upper bound); no number → null */
export function deadlineDays(...texts: unknown[]): number | null {
  return deadlineRange(...texts)?.max ?? null;
}
/** «5–7 днів» → { min: 5, max: 7 }; «до 7 днів» → { min: 7, max: 7 }; тижні й місяці — у днях */
export function deadlineRange(...texts: unknown[]): { min: number; max: number } | null {
  for (const raw of texts) {
    const t = clean(raw).toLowerCase();
    const m = /(\d+)(?:\s*[–-]\s*(\d+))?\s*(дн|день|дні|днів|дней|дня|dni|dzie|day|тиж|недел|tydz|tygod|week|міс|месяц|mies|month)/.exec(t);
    if (!m) continue;
    const u = m[3];
    const k = /тиж|недел|tydz|tygod|week/.test(u) ? 7 : /міс|месяц|mies|month/.test(u) ? 30 : 1;
    const max = Number(m[2] ?? m[1]) * k, min = Number(m[1]) * k;
    if (max > 0 && max <= 365) return { min: min > 0 && min < max ? min : max, max };
  }
  return null;
}
/** the 4 phases of the timeline for D days: 7 → 1–2 · 3–5 · 6 · 7 */
/** the 4 phases of the timeline for D days; the first version is always on day 1 — the payment day: 7 → 1 · 2–4 · 5–6 · 7 */
export function timelinePhases(D: number): string[] {
  if (D <= 3) return ["1", String(Math.min(2, D)), String(D), String(D)];
  let b = Math.max(2, Math.round(D * 0.6));
  if (b >= D - 1) b = D - 2;
  const r = (x: number, y: number) => (x === y ? String(x) : `${x}–${y}`);
  return ["1", r(2, b), r(b + 1, D - 1), String(D)];
}
const PREPAY = 50;
/** the 4 payment amounts from the price: 50 € → show → 50% − 50 € → 50%; A + B = price */
export function paymentPlan(price: number): { pre: number; a: number; b: number; extra: number } | null {
  if (!Number.isFinite(price) || price < PREPAY * 2) return null;
  const a = Math.round(price / 2), b = Math.round(price - a);
  return { pre: PREPAY, a, b, extra: a - PREPAY };
}
const money = (n: number, lang: KpLang, cur = "€") => `${new Intl.NumberFormat(LOCALE[lang], { maximumFractionDigits: 0 }).format(n)} ${cur}`;
const curSign = (c?: string | null) => (c === "USD" ? "$" : c === "UAH" ? "₴" : "€");

const REVIEW_BAD_WORDS = /(?<!\p{L})(?:але|но|ale|but)(?!\p{L})/iu;
const REVIEW_BAD = /\d[\d\s.,]*\s*(?:\$|€|дол|грн|гривен|usd|eur|zł|pln|uah|тис|тыс)|[$€]\s*\d|ціна|ціни|цін[уоі]|вартіст|дорог|дешев|бюджет|шаблон|template|szablon|конкурент|інш\w* (?:студі|компані|агенці)|\bале\b|однак|проте|мінус|недолік|зауваж|на жаль|хотіло?сь би|не дуже|затрим|довго|\bprice|cheap|expensive|\bbut\b|however|unfortunately|\bcena|tanio|drogo|\bale\b|niestety|\bно\b|однако|к сожалению|недостат|цена|стоимост/i;
/** a review is fit for a КП: 5 stars, no prices / «шаблон» / competitors / remarks */
export function reviewOk(r: { rating: number | null; text: string }) { return (r.rating === 5 || r.rating == null) && r.text.trim().length >= 40 && !REVIEW_BAD.test(r.text) && !REVIEW_BAD_WORDS.test(r.text); }
/** full text ≤ max, else cut at the end of a sentence; a first sentence longer than max → null (never cut mid-sentence) */
export function shortReview(text: string, max = 220): string | null {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const parts = t.match(/[^.!?…]+[.!?…]+["»)]*\s*/g) ?? [];
  let out = "";
  for (const p of parts) { if ((out + p).trim().length > max) break; out += p; }
  return out.trim() || null;
}
export const reviewKey = (r: { name: string; date: string }) => `${r.name}|${r.date}`;
/** reviews the owner may choose for КП (Settings → «Шаблон КП»): clean, shortened properly */
/** the language a review is written in (the site has no field for it): Polish letters / words, Ukrainian і ї є ґ, Russian ы э ъ ё */
export function reviewLang(text: string): KpLang {
  if (/[ąćęłńśźż]/i.test(text) || /(?<!\p{L})(jest|bardzo|się|polecam|strona|stronę|strony|dla|współpracy|dziękuję|zadowolony|zadowolona|wykonanie|realizacja|zgodnie|ustaleniami)(?!\p{L})/iu.test(text)) return "pl";
  if (!/[а-яіїєґё]/i.test(text)) return "en";
  // Cyrillic: letters only one language has, plus common words (a Russian review may have no ы / э at all)
  const hit = (re: RegExp) => (text.match(re) ?? []).length;
  const ru = hit(/[ыэъё]/gi) * 2 + hit(/(?<!\p{L})(что|это|спасибо|очень|всё|все|получилось|огромное|сделали|нам|как|если|только|теперь)(?!\p{L})/giu);
  const uk = hit(/[іїєґ]/gi) * 2 + hit(/(?<!\p{L})(що|це|дякую|дуже|усе|вийшло|зробили|нам|як|якщо|тільки|тепер)(?!\p{L})/giu);
  return ru > uk ? "ru" : "uk";
}
export function kpReviewPool() {
  return SITE.reviews.filter((r) => reviewOk(r) && !TEAM_NAME.test(r.name.trim()) && !TEAM_IN_TEXT.test(r.text)).flatMap((r) => { const text = shortReview(r.text); return text ? [{ key: reviewKey(r), name: r.name, text, date: r.date, source: r.source, lang: reviewLang(r.text) }] : []; });
}
/**
 * 2–3 reviews for a КП (owner's rule 26.12.2026): the owner's choice (else all clean ones) → first those written in the КП's
 * language (pl → Polish), then the same niche; names exactly as in the review. A pl / en КП never gets reviews in Cyrillic.
 */
/** a review's text fingerprint: a translation applies only to the exact text it was made from (the site text changed → no translation) */
export const reviewHash = (text: string) => { let h = 5381; for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
/** the Polish translation of a non-Polish review (prepared literally, src/lib/kpReviewsPl.json), only for the same text */
export function reviewPl(r: { key: string; text: string }): string | null {
  const x = (REVIEWS_PL as Record<string, { h: string; pl: string }>)[r.key];
  return x && x.h === reviewHash(r.text) ? x.pl : null;
}
export function pickReviewsV2(o: { chosen: string[]; niche: string; lang: KpLang; n?: number }): Item[] {
  const pool = kpReviewPool();
  let list = o.chosen.length ? pool.filter((r) => o.chosen.includes(r.key)) : pool;
  // pl (owner's rule 26.12.2026): Polish reviews as they are; others — in the original with a literal Polish translation under it
  // («Tłumaczenie»), and only if that translation exists and fits the card; en: never Cyrillic
  if (o.lang === "pl") list = list.filter((r) => r.lang === "pl" || (reviewPl(r) && r.text.length <= 160));
  else if (o.lang === "en") list = list.filter((r) => !/[\u0400-\u04FF]/.test(r.text));
  const words = clean(o.niche).toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length >= 4).map((w) => w.slice(0, 5));
  const score = (r: { text: string; lang: KpLang }) => (r.lang === o.lang ? 2 : 0) + (words.some((w) => r.text.toLowerCase().includes(w)) ? 1 : 0);
  return [...list].map((r, i) => ({ r, s: score(r), i })).sort((a, b) => b.s - a.s || b.r.text.length - a.r.text.length || a.i - b.i).slice(0, o.n ?? 3)
    .map(({ r }) => { const tr = o.lang === "pl" && r.lang !== "pl" ? reviewPl(r) : null; const t = o.lang === "pl" || o.lang === "en" ? latinName(r.name) : r.name; return tr ? { t, d: r.text, tr } : { t, d: r.text }; });
}
/**
 * the rating exactly as the site's «Відгуки клієнтів» block shows it (website src/data/reviews-ui.js GOOGLE + reviews-block.js merge):
 * every review of the site's data with a 1–5 rating (source site / google; messenger reviews have none) plus the reviews approved
 * on the site (GET /api/reviews) — the average and the count; one function for every КП, nothing fixed
 */
export function siteRating(approved: { rating: number }[] = []) {
  const ok = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5;
  const base = SITE.reviews.filter((r) => ["site", "google"].includes(String(r.source)) && ok(r.rating)).map((r) => r.rating as number);
  const all = [...base, ...approved.map((r) => r.rating).filter(ok)];
  return { count: all.length, rating: all.length ? Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 10) / 10 : 0 };
}
/** a review that names one of us («вдячність Артуру») — not in a КП either: it reads as our own words */
const TEAM_IN_TEXT = /(?<!\p{L})(?:артур|віталі|виталий|витали|vitali|аліна|алин|alin[aey]|artur)\p{L}*/iu;
/** the team's own names never sign a review in a КП (Артур, Віталій, Аліна — in any spelling) */
export const TEAM_NAME = /^(?:артур|віталій|виталий|vitalii|vitaliy|witalij|аліна|алина|alina|artur|arthur)(?!\p{L})/iu;
const PL_TR: Record<string, string> = { а: "a", б: "b", в: "w", г: "h", ґ: "g", д: "d", е: "e", є: "je", ж: "ż", з: "z", и: "y", і: "i", ї: "ji", й: "j", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "ch", ц: "c", ч: "cz", ш: "sz", щ: "szcz", ь: "", ю: "ju", я: "ja", ё: "jo", ы: "y", э: "e", ъ: "", "’": "", "'": "" };
/** a Cyrillic name in Latin letters the Polish way (Крістіна П. → Kristina P., Даніела → Daniela); Latin names stay as they are */
export function latinName(name: string): string {
  if (!/[\u0400-\u04FF]/.test(name)) return name;
  return name.replace(/[\u0400-\u04FF’']/g, (ch) => { const lo = ch.toLowerCase(); const t = PL_TR[lo] ?? ch; return ch !== lo && t ? t[0].toUpperCase() + t.slice(1) : t; });
}
// ніші кейсів сайту (поле niche в cases.js) і слова, за якими лід до них належить (uk / ru / pl / en)
const NICHE_WORDS: [string, RegExp][] = [
  ["Будівництво й ремонт", /буд(ів|ов)|ремонт|budow|remont|construct|renovat|покрів|кровл|дах|фасад|підлог|floor|epox|сонячн|solar|бригад/],
  ["Медицина", /стомат|dental|dentyst|stomat|ортодон|клінік|клиник|klinik|clinic|медиц|medyc|medic|лікар|врач|lekarz|гінек/],
  ["Б’юті", /салон|красот|краси|beauty|urod|kosmet|косметол|манік|маник|nail|перукар|парикмах|fryzjer|barber|барбер|spa\b|брів|бров|вій|ресниц|skin|епіляц/],
  ["Авто", /авто|auto|samoch|car\b|cars\b|шиномонт|детейл/],
  ["Магазини та виробництво", /магазин|одяг|одежд|sklep|odzież|odzie|shop|store|товар|виробн|производ|produkc|меблі|мебел|meble/],
  ["Туризм та івенти", /тур(изм|из)|подорож|путешеств|podróż|travel|event|івент|ивент|весіл|свадьб|wesel/],
  ["Нерухомість", /нерухом|недвиж|nieruchom|real estate|realty|котедж|коттедж|апартамент|apartament/],
  ["Послуги для бізнесу", /маркетинг|marketing|агенц|agenc|консалт|consult|юрид|юрист|prawn|бухгалт|księg|легаліз|legaliz|бренд|продакшн/],
  ["Особистий бренд", /блогер|bloger|музик|muzyk|artist|коуч|coach|експерт|ekspert/],
];
// країна / місто кейсу (з підпису) → мова КП, для якої він «свій»
const CASE_PLACE: Record<string, RegExp> = {
  pl: /польщ|вроцлав|люблін|варшав|краків|гданськ|познань|pol|wroc/i,
  uk: /україн|київ|львів|дніпр|одес|харків|карпат|київська/i,
  ru: /україн|київ|львів|дніпр|одес|харків|карпат|київська/i,
  en: /британ|сша|нью-йорк|дубай|іспан|європ|амстердам|португал|барселон|берлін|німеч|чехі/i,
};
const caseType = (t: string) => /магазин|shop|sklep|каталог|e-?commerce/.test(t) ? "Інтернет-магазин" : /корпор|corporate|firmow|багатомов|многояз|wielojęz|multiling/.test(t) ? "Корпоративний сайт" : /редизайн|redesign/.test(t) ? "Редизайн" : /візитк|визитк|wizytów|business card|ленд|landing/.test(t) ? "Лендинг" : "";
/**
 * 3 site cases closest to the lead (owner's rule 26.12.2026), only with a real screenshot: the same niche (and the same narrow
 * niche, e.g. «Будівництво» before «Сонячні електростанції») → the same site type → the КП's country / language → the newest
 * (the site lists them newest first).
 */
// a niche with no cases of its own → the adjacent one, weaker than «the same type» for a multilingual lead
const NEAR_NICHE: [RegExp, string][] = [[/логіст|логист|logist|transport|перевез|вантаж|груз|spedy/, "Авто"]];
// a case site with language versions: its address has a language part (stasautoimport.com/ua, commongroup.es/en/)
const MULTI_PATH = /^\/(?:ua|uk|en|pl|ru|de|cs|es|it|fr)(?:\/|$)/i;
export function caseIsMulti(href: string): boolean { try { return MULTI_PATH.test(new URL(href).pathname); } catch { return false; } }
/**
 * multi — a multilingual lead (owner's rule 26.12.2026): with no cases of its own niche, multilingual cases come first,
 * before an adjacent industry (logistics → not «Авто»)
 */
export function pickCasesV2(siteType: string, niche: string, n = 3, lang: KpLang = "uk", multi = false): Item[] {
  const t = siteType.toLowerCase(), ni = niche.toLowerCase();
  const wantNiche = NICHE_WORDS.find(([, re]) => re.test(ni))?.[0] ?? "";
  const wantType = caseType(t);
  const near = wantNiche ? "" : NEAR_NICHE.find(([re]) => re.test(ni))?.[1] ?? "";
  const stem = (w: string) => w.toLowerCase().replace(/[^\p{L}]/gu, "").slice(0, 5);
  const words = ni.split(/[^\p{L}]+/u).filter((w) => w.length >= 4).map(stem);
  const score = (c: (typeof SITE.cases)[number]) => {
    const sub = c.label.split("·")[0].trim();
    const narrow = sub.toLowerCase() !== c.niche.toLowerCase() && words.some((w) => stem(sub) === w || sub.toLowerCase().split(/\s+/).some((x) => stem(x) === w));
    // опис кейсу: про ту саму нішу — плюс (барбершоп для салону; відбілювання зубів для стоматології — навіть з іншої категорії),
    // про іншу нішу — мінус (відбілювання зубів у категорії «Б’юті» не підходить салону)
    const desc = c.desc.toLowerCase();
    const wantRe = NICHE_WORDS.find(([k]) => k === wantNiche)?.[1];
    const descHit = !!wantRe && wantRe.test(desc);
    const descOther = NICHE_WORDS.some(([k, re]) => k !== wantNiche && k !== c.niche && re.test(desc));
    const inNiche = !!wantNiche && c.niche === wantNiche;
    return (inNiche ? 100 : descHit ? 60 : 0) + (inNiche && descHit ? 30 : 0) + (inNiche && descOther && !descHit ? -15 : 0)
      + (narrow ? 50 : 0) + (near && c.niche === near ? 40 : 0) + (multi && caseIsMulti(c.href) ? 80 : 0) + (wantType && c.type === wantType ? 10 : 0) + (CASE_PLACE[lang]?.test(c.label) ? 3 : 0);
  };
  return SITE.cases.filter((c) => c.img).map((c, i) => ({ c, s: score(c), i })).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, n)
    .map(({ c }) => ({ t: c.name, d: (lang !== "uk" ? (c.labels as Record<string, string> | undefined)?.[lang] : "") || c.label, img: c.img, href: c.href }));
}

// ── the AI version of the deck ──
const hash = (v: unknown) => { const s = JSON.stringify(v); let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
const sl = (id: string, type: SlideType, data: SlideData): DeckSlide => ({ id, type, on: true, edited: false, ai: hash(data), data });

export function aiDeck(i: KpInput, ctx: DeckCtx = {}): DeckSlide[] {
  const t = L[i.lang], lang = i.lang, f = i.facts, d = f.kpDraft ?? {};
  const client = kpTitle(i.lead);
  const price = kpPrice(i);
  // the «Шаблон КП» preset for this site type: the base where the conversation gave nothing (kpDraft always wins)
  const P = presetFor(presetTypeOf(kpSiteType(i), f.languages ?? []), lang, i.settings.template.presets);
  // термін: з розмови, інакше із заготовки («5–7 днів» — діапазон показується як є, «7» — «до 7 днів»)
  // термін (правило власника 26.12.2026): як на сайті для цього типу сайту (або змінений власником у «Шаблоні КП»);
  // термін з картки ліда (його вписує людина) — лише якщо він більший; термін із розбору розмови AI на КП не впливає
  const ST = siteTerm(presetTypeOf(kpSiteType(i), f.languages ?? []), lang, i.settings.template.presets);
  const LT = deadlineRange(i.lead.projectDeadline);
  const R = ST && LT ? (LT.max > ST.max ? LT : ST) : ST ?? LT;
  const D = R?.max ?? null;
  const span = (txt: string, upTo: string) => (R && R.min < R.max ? `${R.min}–${txt}` : `${upTo}${upTo ? " " : ""}${txt}`);
  const daysTxt = (n: number) => `${n} ${plural(lang, n, DAYS)}`;
  const dl = kpDeadline(i);
  const out: DeckSlide[] = [];
  const shop = presetTypeOf(kpSiteType(i), f.languages ?? []) === "shop";
  // a shop sells goods: «фото робіт» → «фото товару»
  const goods = (x: string) => (shop ? x.replace(/фото\s+(?:наших\s+)?робіт(?:\s+майстрів)?/giu, "фото товару").replace(/фото\s+работ/giu, "фото товара").replace(/zdjęcia\s+realizacji/giu, "zdjęcia produktów").replace(/photos of (?:the )?work/giu, "product photos") : x);
  const presetBlocks = parseItems(P?.blocks);
  const rawPages = f.pages?.length ? f.pages : presetBlocks.length ? [{ name: t.homePage, blocks: presetBlocks.map((x) => x.t) }] : [];
  const notes = new Map([...presetBlocks, ...parseItems(d.blockNotes)].map((x) => [clientName(x.t, lang).toLowerCase(), { raw: x.t, d: x.d }]));
  const pages = rawPages.map((p) => ({ ...p, name: clientName(p.name, lang), blocks: p.blocks.map((b) => goods(clientName(b, lang))) }));
  const main = pages[0];
  const noteOf = (b: string) => { const n = notes.get(b.toLowerCase()); return goods(clientSentence(n?.d || blockNote(b, lang, shop), lang, n?.raw ?? b)); };
  const txt = (x: unknown) => goods(clientSentence(clean(x), lang));
  const ttl = (x: unknown) => { let v = fixSpacing(clean(x)); for (const [re, w] of JARGON_INLINE) v = v.replace(re, w[lang]); return goods(v); };
  const items2 = (list: Item[]) => list.map((x) => ({ ...x, t: goods(clientName(x.t, lang)), d: x.d ? txt(x.d) : "" }));

  out.push(sl("cover", "cover", { kicker: `${t.forKp} ${client}`, title: ttl(d.headline) || ttl(P?.headline) || `${t.siteFor} ${client}`, chips: [price, D ? span(daysGen(lang, D), t.upTo.toLowerCase()) : dl, ttl(d.hook)].filter(Boolean) }));
  // the conversation first (kpDraft.steps, then the client's needs), the preset only when it said nothing
  const cap = (x: string) => x.charAt(0).toLocaleUpperCase(LOCALE[lang]) + x.slice(1);
  const steps = items2(parseItems(d.steps).length ? parseItems(d.steps) : (f.needs ?? []).length ? (f.needs ?? []).map((n) => ({ t: cap(fixSpacing(clean(n))), d: "" })) : parseItems(P?.steps));
  // the idea needs a title: the conversation's concept, else the preset's headline when the cover already has another one
  const coverTitle = out[0].data.title;
  const ideaTitle = ttl(d.concept) || ttl(d.solution) || (P && ttl(P.headline) !== coverTitle ? ttl(P.headline) : "");
  out.push(sl("idea", "idea", { kicker: t.idea, title: ideaTitle, text: txt(clean(d.audience) || clean(d.problem) || clean(f.summary) || clean(P?.audience)), items: steps.slice(0, 4) }));
  if (main) {
    const items = main.blocks.map((b) => ({ t: b, d: noteOf(b) }));
    out.push(sl("structure", "structure", { kicker: pages.length > 1 ? `${t.structurePage} 1` : t.structure, title: `${main.name}: ${items.length} ${plural(lang, items.length, BLOCKS)}`, items }));
    // balanced: 7 → 4 + 3, 8 → 4 + 4, 13 → 5 + 4 + 4 (never a slide with one lonely block)
    // up to 6 blocks: the structure slide itself shows them with descriptions (no «Блоки детально» repeating the same names)
    const chunks = items.length <= 6 ? 0 : Math.ceil(items.length / 6), per = Math.ceil(items.length / Math.max(1, chunks));
    for (let k = 0; k < chunks; k++) out.push(sl(`blocks-${k + 1}`, "blocks", { kicker: `${main.name} · ${t.blocksOf} ${k * per + 1}–${Math.min(items.length, k * per + per)}`, title: [t.g1, t.g2, t.g3][Math.min(k, 2)], part: k }));
  }
  const rest = pages.slice(1);
  rest.forEach((p, n) => {
    if (p.blocks.length >= 4) out.push(sl(`page-${n + 2}`, "pages", { kicker: `${t.structurePage} ${n + 2}`, title: `${t.page}: ${p.name}`, items: p.blocks.map((b) => ({ t: b, d: noteOf(b) })) }));
  });
  const small = rest.filter((p) => p.blocks.length < 4);
  if (small.length) out.push(sl("pages", "pages", { kicker: t.pages, title: t.pagesTitle, items: small.map((p) => ({ t: p.name, d: p.blocks.length ? txt(p.blocks.join(", ")) : noteOf(p.name) })) }));
  const feat = parseHeaded(d.feature);
  out.push(sl("feature", "feature", { kicker: t.feature, title: ttl(feat.title), text: txt(feat.text), items: items2(feat.items) }));
  out.push(sl("cases", "cases", { kicker: t.cases, title: t.casesTitle, items: pickCasesV2(kpSiteType(i), String(f.niche ?? i.lead.niche ?? ""), 3, lang, presetTypeOf(kpSiteType(i), f.languages ?? []) === "multilingual" || (f.languages?.length ?? 0) > 1) }));
  const nicheText = `${f.niche ?? ""} ${i.lead.niche ?? ""} ${kpSiteType(i)} ${client}`;
  const mock = MOCKS.find(([re]) => re.test(nicheText))?.[1] ?? MOCK_GENERIC;
  const [lS, lN, lP, lC] = MOCK_LABELS[lang], [pn, pp] = MOCK_PERSON[lang];
  const o = ORDER[lang], b = BOOKING[lang];
  const mk = shop
    ? { big: o.head, rows: [{ t: o.L[0], d: o.item }, CLOTHES.test(nicheText) ? { t: o.L[1], d: o.size } : { t: o.L[2], d: o.qty }, { t: o.L[3], d: o.delivery }, { t: o.L[4], d: pp }] }
    : BOOKED.test(nicheText)
      ? { big: b.head, rows: [{ t: b.L[0], d: mock.service[lang] }, { t: b.L[1], d: b.time }, { t: lN, d: pn }, { t: lP, d: pp }] }
      : { big: "", rows: [{ t: lS, d: mock.service[lang] }, { t: lN, d: pn }, { t: lP, d: pp }, { t: lC, d: mock.comment[lang] }] };
  out.push(sl("leads", "leads", { kicker: t.leads, title: t.leadsTitle, text: t.leadsText, note: t.fake, ...mk }));
  out.push(sl("why", "why", { kicker: t.why, title: t.whyTitle, items: pickReviewsV2({ chosen: i.settings.template.reviews, niche: String(f.niche ?? i.lead.niche ?? ""), lang }) }));
  const ph = D ? timelinePhases(D) : [];
  const tl: Item[] = [[t.t1, t.t1d], [t.t2, t.t2d], [t.t3, t.t3d], [t.t4, t.t4d]].map(([a, b], n) => ({ t: a, d: b, k: ph.length === 4 ? ph[n] : "", l: ph.length === 4 ? (n === 0 ? t.payDay : ph[n].includes("–") ? UNIT_RANGE[lang] : UNIT_DAY[lang]) : "" }));
  out.push(sl("timeline", "timeline", { kicker: t.timeline, title: D ? (R && R.min < R.max ? span(daysGen(lang, D), "") : `${t.upTo} ${daysGen(lang, D)}`) : dl, note: t.tNote, items: tl }));
  // «що входить»: at most 9 lines (the slide holds 9), «Запуск за N днів» always last
  const inc: Item[] = [];
  if (main) inc.push({ t: `${main.name}: ${main.blocks.length} ${plural(lang, main.blocks.length, BLOCKS)}`, d: "" });
  if (rest.length) inc.push({ t: `${t.pagesLabel}: ${rest.slice(0, 4).map((p) => p.name).join(" · ")}${rest.length > 4 ? ` + ${t.more1} ${rest.length - 4} ${plural(lang, rest.length - 4, PAGES_MORE)}` : ""}`, d: "" });
  const langs = f.languages ?? [];
  if (langs.length > 1) inc.push({ t: `${t.incLangs}: ${langs.map((l) => LANG_SHORT[l] ?? l.toUpperCase()).join(" · ")}`, d: "" });
  else if (langs.length === 1) inc.push({ t: `${t.incLangs}: ${LANG_NAME[langs[0]] ?? langs[0]}`, d: "" });
  // from the preset (= the site's price table) — not what the page list already says («Кошик» page ↔ «Кошик» item)
  const pageNames = new Set(pages.map((p) => p.name.toLowerCase()));
  const pinc = parseItems(P?.includes).map((x) => ({ t: x.d ? `${x.t} — ${x.d}` : x.t, d: "" })).filter((x) => !pageNames.has(x.t.toLowerCase()));
  inc.push(...pinc);
  const said = pinc.map((x) => x.t.toLowerCase()).join(" ");
  for (const [txt, re] of [[t.incLeads, /telegram/], [t.incMobile, /телефон|mobil|phone/], [t.incSeo, /seo/]] as const) if (!re.test(said)) inc.push({ t: txt, d: "" });
  inc.splice(D ? 8 : 9);
  if (D) inc.push({ t: `${t.incLaunch} ${span(lang === "pl" ? daysGen(lang, D) : daysTxt(D), "")}`, d: "" });
  out.push(sl("price", "price", { kicker: t.price, big: price, text: t.priceSub, items: inc }));
  const amount = Number(i.lead.amount), cur = curSign(i.lead.currency);
  const plan = Number.isFinite(amount) && amount > 0 && cur !== "₴" ? paymentPlan(amount) : null;
  // «≈ X ₴ за курсом НБУ» — only for clients who pay in hryvnias (uk / ru КП)
  const rate = ctx.rate && ctx.rate.eur > 0 && (lang === "uk" || lang === "ru") ? ctx.rate : null;
  const uah = rate ? `≈ ${new Intl.NumberFormat(LOCALE[lang]).format(Math.round((PREPAY * rate.eur) / 10) * 10)} ₴ ${t.preD} ${rate.date}; ${t.preD2}` : "";
  const pre = cur === "₴" && rate ? `${new Intl.NumberFormat(LOCALE[lang]).format(Math.round((PREPAY * rate.eur) / 100) * 100)} ₴` : money(PREPAY, lang);
  out.push(sl("payment", "payment", {
    kicker: t.payment, title: t.payTitle,
    items: [
      { k: pre, l: t.pre, t: t.preT, d: cur === "₴" ? "" : uah },
      { k: "→", l: t.show, t: t.showT, d: t.showD },
      { k: plan ? money(plan.a, lang, cur) : "50%", l: t.half, t: t.halfT, d: plan ? `${t.halfD} ${money(plan.extra, lang, cur)}.` : t.halfPct },
      { k: plan ? money(plan.b, lang, cur) : "50%", l: t.half2, t: t.half2T, d: plan ? t.half2D : t.half2Pct },
    ],
    big: plan ? `${money(plan.a, lang, cur)} + ${money(plan.b, lang, cur)} = ${money(amount, lang, cur)}` : "", text: plan ? t.noHidden : "", note: t.mono,
  }));
  const hp = i.settings.template.hostingPrice;
  out.push(sl("hosting", "hosting", { kicker: t.hosting, big: hp ? `${hp} €` : "", text: hp ? t.perMonth : "", items: hp ? (i.settings.template.hostingItems.length ? i.settings.template.hostingItems.map((x) => ({ t: x, d: "" })) : HOSTING_ITEMS[lang]) : [] }));
  const ex = parseHeaded(d.extras);
  out.push(sl("later", "later", { kicker: t.later, title: ttl(ex.title), text: txt(ex.text), items: items2(ex.items), note: price ? `${t.notIncluded} ${price}` : "" }));
  out.push(sl("start", "start", { kicker: t.start, title: t.startTitle, chips: [t.firstVar, D ? (R && R.min < R.max ? `${t.incLaunch.toLowerCase()} ${span(daysGen(lang, D), "")}` : `${t.launchUpTo} ${daysGen(lang, D)}`) : ""].filter(Boolean) }));
  return out.map((s) => ({ ...s, on: !i.settings.template.off.includes(s.type) }));
}

// ── merge: the AI version follows new facts; the owner's edited slides stay (and say «є новіша AI-версія») ──
export type MergedSlide = DeckSlide & { aiNew?: boolean; aiData?: SlideData };
export function mergeDeck(stored: KpDoc | null, fresh: DeckSlide[]): { theme: KpTheme; slides: MergedSlide[] } {
  if (!stored) return { theme: DEFAULT_THEME, slides: fresh };
  const freshBy = new Map(fresh.map((s) => [s.id, s]));
  const out: MergedSlide[] = [];
  for (const s of stored.slides) {
    const base = s.id.split("~")[0];
    const f = freshBy.get(base);
    const dup = s.id.includes("~");
    if (dup) { out.push({ ...s, aiData: f?.data }); continue; }
    if (s.edited) { out.push({ ...s, aiNew: !!f && f.ai !== s.ai, aiData: f?.data }); continue; }
    if (f) out.push({ ...f, on: s.on });
  }
  // new AI slides go after the slide that precedes them in the AI order
  fresh.forEach((f, n) => {
    if (out.some((s) => s.id === f.id)) return;
    const prev = fresh.slice(0, n).reverse().find((p) => out.some((s) => s.id === p.id));
    const at = prev ? out.findIndex((s) => s.id === prev.id) + 1 : 0;
    out.splice(at, 0, f);
  });
  return { theme: stored.theme ?? DEFAULT_THEME, slides: out };
}
/** what is stored: only the owner's state (edited data, on/off, order, duplicates); the rest follows the AI version */
export function toStored(m: { theme: KpTheme; slides: MergedSlide[] }): KpDoc {
  return { v: 2, theme: m.theme, slides: m.slides.map((s) => ({ id: s.id, type: s.type, on: s.on, edited: s.edited, ai: s.ai, data: s.data })) };
}

// ── editing operations (all return a new document or an error) ──
export type DeckOp =
  | { op: "set"; id: string; f: string; v: string }
  | { op: "toggle"; id: string; on: boolean }
  | { op: "move"; id: string; dir: -1 | 1 }
  | { op: "dup"; id: string }
  | { op: "remove"; id: string }
  | { op: "reset"; id: string }
  | { op: "acceptAi"; id: string }
  | { op: "keepMine"; id: string }
  | { op: "addItem"; id: string; at?: number }
  | { op: "delItem"; id: string; at: number }
  | { op: "theme"; theme: Partial<KpTheme> };
const FIELD = /^(kicker|title|text|note|big)$|^chips\.(\d{1,2})$|^(items|rows)\.(\d{1,2})\.(t|d|k|l|tr)$/;
export function applyOp(m: { theme: KpTheme; slides: MergedSlide[] }, op: DeckOp, rnd = () => Math.random().toString(36).slice(2, 6)): { ok: true; doc: KpDoc } | { ok: false; error: string } {
  const slides = m.slides.map((s) => ({ ...s, data: structuredClone(s.data) }));
  const idx = "id" in op ? slides.findIndex((s) => s.id === op.id) : -1;
  if ("id" in op && idx < 0) return { ok: false, error: "Слайд не знайдено" };
  const s = slides[idx];
  const touch = () => { s.edited = true; };
  switch (op.op) {
    case "set": {
      const mm = FIELD.exec(op.f);
      if (!mm) return { ok: false, error: "Невідоме поле" };
      const v = String(op.v ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
      if (mm[1]) (s.data as Record<string, unknown>)[mm[1]] = v;
      else if (mm[2] != null) { const n = Number(mm[2]); const c = [...(s.data.chips ?? [])]; if (n > c.length) return { ok: false, error: "Немає такого пункту" }; c[n] = v; s.data.chips = c.filter((x, j) => x || j < n); }
      else { const list = s.data[mm[3] as "items" | "rows"] ?? []; const n = Number(mm[4]); if (!list[n]) return { ok: false, error: "Немає такого пункту" }; list[n] = { ...list[n], [mm[5]]: v }; s.data[mm[3] as "items" | "rows"] = list; }
      touch(); break;
    }
    case "toggle": s.on = !!op.on; break;
    case "move": { const j = idx + op.dir; if (j < 0 || j >= slides.length) return { ok: false, error: "Далі нікуди" }; [slides[idx], slides[j]] = [slides[j], slides[idx]]; break; }
    case "dup": slides.splice(idx + 1, 0, { ...s, id: `${s.id.split("~")[0]}~${rnd()}`, edited: true, data: structuredClone(s.data) }); break;
    case "remove": if (!s.id.includes("~")) return { ok: false, error: "Видалити можна лише копію; основний слайд — вимкнути" }; slides.splice(idx, 1); break;
    case "reset": case "acceptAi": if (!s.aiData) return { ok: false, error: "AI-версії цього слайда немає" }; s.data = structuredClone(s.aiData); s.edited = s.id.includes("~"); s.ai = hash(s.aiData); s.aiNew = false; break;
    case "keepMine": if (s.aiData) s.ai = hash(s.aiData); s.aiNew = false; break;
    case "addItem": { const key = s.type === "leads" ? "rows" : "items"; const list = [...(s.data[key] ?? [])]; list.splice(op.at ?? list.length, 0, { t: "", d: "" }); s.data[key] = list.slice(0, 24); touch(); break; }
    case "delItem": { const key = s.type === "leads" ? "rows" : "items"; const list = [...(s.data[key] ?? [])]; if (!list[op.at]) return { ok: false, error: "Немає такого пункту" }; list.splice(op.at, 1); s.data[key] = list; touch(); break; }
    case "theme": {
      const th = { ...m.theme, ...op.theme };
      if (th.kind !== "alpha" && th.kind !== "brand") return { ok: false, error: "Тема: alpha | brand" };
      if (!/^#[0-9a-fA-F]{6}$/.test(th.accent)) return { ok: false, error: "Колір — #RRGGBB" };
      th.font = String(th.font ?? "").trim();
      if (th.font && !/^[A-Za-z0-9 ]{2,40}$/.test(th.font)) return { ok: false, error: "Шрифт — назва з Google Fonts (латиницею)" };
      return { ok: true, doc: toStored({ theme: th, slides }) };
    }
  }
  return { ok: true, doc: toStored({ theme: m.theme, slides }) };
}

// ── visibility: a slide without data is not shown ──
export function slideEmpty(s: DeckSlide, all: DeckSlide[]): boolean {
  const d = s.data, has = (x?: string) => !!x && !!x.trim(), items = (d.items ?? []).filter((x) => has(x.t) || has(x.d));
  switch (s.type) {
    case "cover": case "start": return !has(d.title);
    case "idea": return !has(d.title) && !has(d.text) && !items.length;
    case "blocks": return !blocksOf(s, all).length;
    case "timeline": return !has(d.title) || !items.length;
    case "structure": case "pages": case "feature": case "cases": case "payment": return !items.length;
    case "later": return !items.length && !has(d.title);
    case "leads": return !(d.rows ?? []).some((r) => has(r.d));
    case "why": return false;
    case "price": case "hosting": return !has(d.big);
  }
}
function blocksOf(s: DeckSlide, all: DeckSlide[]): { item: Item; n: number }[] {
  const st = all.find((x) => x.type === "structure" && !x.id.includes("~")) ?? all.find((x) => x.type === "structure");
  const items = (st?.data.items ?? []).map((item, n) => ({ item, n })).filter(({ item }) => item.t.trim() || item.d.trim());
  const k = s.data.part ?? 0;
  const parts = Math.max(1, all.filter((x) => x.type === "blocks" && !x.id.includes("~")).length);
  const per = Math.max(1, Math.ceil(items.length / parts));
  return items.slice(k * per, k * per + per);
}
export function visibleSlides(slides: DeckSlide[]) { return slides.filter((s) => s.on && !slideEmpty(s, slides)); }

// ── HTML ──
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export type RenderMode = "site" | "preview" | "print" | "edit";
type R = { mode: RenderMode; lang: KpLang; t: Dict; client: string; settings: KpSettings; all: DeckSlide[]; slug: string; approved?: { rating: number }[] };
/** an editable text: in the editor contenteditable with a placeholder; elsewhere — nothing when empty */
function ed(r: R, sid: string, f: string, v: string | undefined, tag = "span", cls = "", ph = ""): string {
  const val = (v ?? "").trim();
  if (r.mode !== "edit") return val ? `<${tag}${cls ? ` class="${cls}"` : ""}>${tag === "h1" || tag === "h2" ? markKey(val) : esc(val)}</${tag}>` : "";
  return `<${tag} class="${cls}${val ? "" : " ph"}" data-s="${esc(sid)}" data-f="${esc(f)}" data-ph="${esc(ph || "…")}" contenteditable="plaintext-only" spellcheck="true">${esc(val)}</${tag}>`;
}
const pad2 = (n: number) => String(n).padStart(2, "0");
/** the key word of a heading on a blue plaque, as on the site: «*слово*» (the owner's choice) → a number phrase («5–7 днів»,
 *  «7 блоків», «50 €») → the last word (with the one before it when the last is short); the rest stays plain */
export function markKey(title: string): string {
  const m = /\*([^*]{1,40})\*/.exec(title);
  if (m) return esc(title.slice(0, m.index)) + `<mark>${esc(m[1])}</mark>` + esc(title.slice(m.index + m[0].length).replace(/\*/g, ""));
  const num = /\d[\d\s.,–-]*\s*(?:€|₴|zł|\$|%|[\p{L}’']+)/u.exec(title);
  if (num && num[0].length <= 24) return esc(title.slice(0, num.index)) + `<mark>${esc(num[0].trim())}</mark>` + esc(title.slice(num.index + num[0].trimEnd().length));
  const w = /(?:^|\s)((?:[\p{L}’'-]{2,3}\s)?[\p{L}’'-]{3,}[»"”]?)([.!?…]?)$/u.exec(title);
  if (!w) return esc(title);
  const at = title.length - w[1].length - w[2].length;
  return esc(title.slice(0, at)) + `<mark>${esc(w[1])}</mark>` + esc(w[2]);
}
/** a site screenshot: on the site — a path of the same origin (CSP img-src 'self'); in the CRM preview / PDF — the full site address */
const imgSrc = (r: R, p: string) => (/^https:\/\//.test(p) ? p : r.mode === "site" ? p : `${r.settings.siteUrl}${p}`);

function slideHtml(s: DeckSlide, r: R, n: number): { dark: boolean; html: string; foot?: string } {
  const d = s.data, t = r.t, id = s.id;
  const head = `${ed(r, id, "kicker", d.kicker, "p", "k", "Надпис-категорія")}`;
  const h2 = (ph = "Заголовок") => ed(r, id, "title", d.title, "h2", "h", ph);
  const items = (key: "items" | "rows" = "items") => (d[key] ?? []).map((x, j) => ({ x, j })).filter(({ x }) => r.mode === "edit" || x.t.trim() || x.d.trim());
  const chips = (list?: string[]) => (list ?? []).map((c, j) => ({ c, j })).filter(({ c }) => r.mode === "edit" || c.trim()).map(({ c, j }) => ed(r, id, `chips.${j}`, c, "span", "chip", "чип")).join("");
  switch (s.type) {
    case "cover": {
      const c = r.all.find((x) => x.type === "cases")?.data.items?.find((x) => x.img);
      const shot = c?.img ? `<figure class="shot"><div class="bar3"><i></i><i></i><i></i></div><img src="${esc(imgSrc(r, c.img))}" alt="${esc(c.t)}" loading="eager" decoding="async" width="1200" height="750"><figcaption>${esc(c.t)}${c.d ? ` · ${esc(c.d)}` : ""}</figcaption></figure>` : "";
      return { dark: true, html: `<div class="cov${shot ? " has" : ""}"><div class="cov-t">${head}${ed(r, id, "title", d.title, "h1", "h1", "Заголовок-ідея")}<div class="chips">${chips(d.chips)}</div></div>${shot}</div>` };
    }
    case "idea":
      return { dark: false, html: `${head}${h2("Фраза-концепція")}<div class="two"><div>${ed(r, id, "text", d.text, "p", "lead", "Абзац про аудиторію клієнта")}</div><ol class="nums">${items().map(({ x, j }) => `<li><b class="n">${pad2(j + 1)}</b><div>${ed(r, id, `items.${j}.t`, x.t, "strong", "", "Крок")}${ed(r, id, `items.${j}.d`, x.d, "span", "", "Пояснення")}</div></li>`).join("")}</ol></div>` };
    case "structure":
    {
      // no «Блоки детально» slides for this page → the descriptions go here
      const detailed = !r.all.some((x) => x.type === "blocks" && x.on);
      const list = items();
      if (!detailed) return { dark: false, html: `${head}${h2()}<ol class="map${list.length > 8 ? " m3" : ""}">${list.map(({ x, j }) => `<li><b class="n">${pad2(j + 1)}</b>${ed(r, id, `items.${j}.t`, x.t, "strong", "", "Блок")}</li>`).join("")}</ol>` };
      const g = list.length <= 4 ? "g2" : "g3";
      return { dark: false, html: `${head}${h2()}<div class="grid ${g} fill">${list.map(({ x, j }) => `<div class="card"><span class="no">${pad2(j + 1)}</span><div>${ed(r, id, `items.${j}.t`, x.t, "strong", "", "Блок")}${ed(r, id, `items.${j}.d`, x.d, "span", "", "Опис блоку")}</div></div>`).join("")}</div>` };
    }
    case "blocks": {
      const st = r.all.find((x) => x.type === "structure" && !x.id.includes("~")) ?? r.all.find((x) => x.type === "structure");
      const list = blocksOf(s, r.all);
      const g = list.length === 4 ? "g2" : list.length <= 3 ? `g${Math.max(1, list.length)}` : "g3";
      return { dark: false, html: `${head}${h2("Заголовок-хід")}<div class="grid ${g} fill">${list.map(({ item, n: j }) => `<div class="card"><span class="no">${pad2(j + 1)}</span><div>${ed(r, st?.id ?? "structure", `items.${j}.t`, item.t, "strong", "", "Блок")}${ed(r, st?.id ?? "structure", `items.${j}.d`, item.d, "span", "", "Що це і навіщо")}</div></div>`).join("")}</div>` };
    }
    case "pages":
      // up to 6 pages / blocks: big numbered cards; more — a two-column list
      if (items().length <= 6) return { dark: false, html: `${head}${h2()}<div class="grid ${items().length <= 4 ? "g2" : "g3"} fill">${items().map(({ x, j }) => `<div class="card"><span class="no">${pad2(j + 1)}</span><div>${ed(r, id, `items.${j}.t`, x.t, "strong", "", "Назва")}${ed(r, id, `items.${j}.d`, x.d, "span", "", "Що там")}</div></div>`).join("")}</div>` };
      return { dark: false, html: `${head}${h2()}<ol class="cols">${items().map(({ x, j }) => `<li><b class="n">${pad2(j + 1)}</b><div>${ed(r, id, `items.${j}.t`, x.t, "strong", "", "Назва")}${ed(r, id, `items.${j}.d`, x.d, "span", "", "Що там")}</div></li>`).join("")}</ol>` };
    case "feature":
      return { dark: false, html: `${head}${h2()}${ed(r, id, "text", d.text, "p", "lead sm", "Пояснення")}<div class="grid g3 fill">${items().map(({ x, j }) => `<div class="card"><span class="no">${pad2(j + 1)}</span>${ed(r, id, `items.${j}.t`, x.t, "strong", "", "Пункт")}${ed(r, id, `items.${j}.d`, x.d, "span", "", "Опис")}</div>`).join("")}</div>` };
    case "cases": {
      const url = `${r.settings.siteUrl}/cases?utm_source=kp&utm_medium=proposal`;
      return { dark: false, html: `${head}${h2()}<div class="grid g3 cases">${items().map(({ x, j }) => `<a class="case" ${x.href && r.mode !== "edit" ? `href="${esc(x.href)}" target="_blank" rel="noopener"` : ""} data-click="case">${x.img ? `<img src="${esc(imgSrc(r, x.img))}" alt="${esc(x.t)}" loading="${r.mode === "print" ? "eager" : "lazy"}" decoding="async" width="1200" height="750">` : ""}${ed(r, id, `items.${j}.t`, x.t, "strong", "", "Назва")}${ed(r, id, `items.${j}.d`, x.d, "span", "", "Ніша · місто")}</a>`).join("")}</div><a class="btn" href="${esc(url)}" target="_blank" rel="noopener" data-click="more_projects">${esc(t.more)} →</a>` };
    }
    case "leads":
      return { dark: false, html: `<div class="two mid"><div>${head}${h2()}${ed(r, id, "text", d.text, "p", "lead sm", "Пояснення")}</div><div class="tg"><div class="tg-h"><i></i><div><b>${esc(t.botName)}</b><span>${esc(t.botSub)}</span></div></div><div class="tg-m">${r.mode === "edit" ? ed(r, id, "big", d.big, "b", "", t.newLead) : `<b>${esc(d.big?.trim() || t.newLead)}</b>`}${items("rows").map(({ x, j }) => `<p>${ed(r, id, `rows.${j}.t`, x.t, "span", "lb", "Поле")}: ${ed(r, id, `rows.${j}.d`, x.d, "span", "", "значення")}</p>`).join("")}<time>14:02</time></div>${ed(r, id, "note", d.note, "p", "tg-n", "Підпис")}</div></div>` };
    case "why": {
      const g = siteRating(r.approved);
      const stats = `<div class="stats"><div><b>${esc(SITE.stats.sitesTotal)}</b><span>${esc(t.sites)} ${esc((SITE.stats.sitesPeriod as Record<string, string>)[r.lang] ?? SITE.stats.sitesPeriod.uk)}</span></div><div><b>${SITE.stats.since}</b><span>${esc(t.since)} ${SITE.stats.since}</span></div><div><b>${g.rating.toLocaleString(LOCALE[r.lang], { minimumFractionDigits: 1 })}</b><span>${esc(t.based)} ${g.count} ${esc(plural(r.lang, g.count, BASED_N))}</span></div></div>`;
      return { dark: false, html: `${head}${h2()}${stats}<div class="grid g3 rv fill">${items().slice(0, 3).map(({ x, j }) => `<blockquote>${ed(r, id, `items.${j}.d`, x.d, "p", "", "Відгук")}${x.tr ? `<div class="tr"><small>Tłumaczenie</small>${ed(r, id, `items.${j}.tr`, x.tr, "p", "", "Переклад")}</div>` : ""}${ed(r, id, `items.${j}.t`, x.t, "cite", "", "Ім'я")}</blockquote>`).join("")}</div>` };
    }
    case "timeline":
      return { dark: false, foot: ed(r, id, "note", d.note, "span", "", "Підпис унизу"), html: `${head}${h2("До N днів")}<hr><div class="row4">${items().map(({ x, j }) => `<div>${x.k?.trim() || r.mode === "edit" ? ed(r, id, `items.${j}.k`, x.k, "b", "big", "1–2") : `<b class="big">${pad2(j + 1)}</b>`}${ed(r, id, `items.${j}.l`, x.l, "span", "unit", "дні")}${ed(r, id, `items.${j}.t`, x.t, "strong", "", "Етап")}${ed(r, id, `items.${j}.d`, x.d, "span", "ds", "Що робимо")}</div>`).join("")}</div>` };
    case "price":
      return { dark: true, html: `${head}<div class="two mid"><div>${ed(r, id, "big", d.big, "p", "sum", "350 €")}${ed(r, id, "text", d.text, "p", "sub", "за сайт під ключ")}</div><ul class="lines">${items().map(({ x, j }) => `<li>${ed(r, id, `items.${j}.t`, x.t, "strong", "", "Що входить")}</li>`).join("")}</ul></div>` };
    case "payment":
      return { dark: false, html: `${head}${h2()}<hr><div class="row4">${items().map(({ x, j }) => `<div>${ed(r, id, `items.${j}.k`, x.k, "b", "big", "175 €")}${ed(r, id, `items.${j}.l`, x.l, "span", "unit", "етап")}${ed(r, id, `items.${j}.t`, x.t, "strong", "", "Назва")}${ed(r, id, `items.${j}.d`, x.d, "span", "ds", "Пояснення")}</div>`).join("")}</div><div class="sumline">${ed(r, id, "big", d.big, "b", "", "A € + B € = Ціна")}${ed(r, id, "text", d.text, "span", "", "без прихованих доплат")}</div>${ed(r, id, "note", d.note, "p", "fine", "Дрібний рядок")}` };
    case "hosting":
      return { dark: true, html: `${head}<div class="two mid"><div>${ed(r, id, "big", d.big, "p", "sum", "20 €")}${ed(r, id, "text", d.text, "p", "sub", "на місяць: …")}</div><ul class="lines">${items().map(({ x, j }) => `<li>${ed(r, id, `items.${j}.t`, x.t, "strong", "", "Пункт")}${ed(r, id, `items.${j}.d`, x.d, "span", "", "Пояснення")}</li>`).join("")}</ul></div>` };
    case "later":
      return { dark: false, foot: ed(r, id, "note", d.note, "span", "", "Не входить у …"), html: `${head}${h2("Що можна додати")}<div class="two"><div>${ed(r, id, "text", d.text, "p", "lead sm", "Пояснення")}</div><ul class="lines">${items().map(({ x, j }) => `<li>${ed(r, id, `items.${j}.t`, x.t, "strong", "", "Пункт")}${ed(r, id, `items.${j}.d`, x.d, "span", "", "")}</li>`).join("")}</ul></div>` };
    case "start": {
      const st = r.settings, tel = st.phone.replace(/[^\d+]/g, "");
      const shown = /^\+380\d{9}$/.test(tel) ? tel.replace(/^(\+380)(\d{2})(\d{3})(\d{2})(\d{2})$/, "$1 $2 $3 $4 $5") : /^\+48\d{9}$/.test(tel) ? tel.replace(/^(\+48)(\d{3})(\d{3})(\d{3})$/, "$1 $2 $3 $4") : st.phone;
      const contacts = [tel ? `<a href="tel:${esc(tel)}" data-click="phone">${esc(shown)}</a>` : "", st.telegram ? `<a href="https://t.me/${esc(st.telegram)}" target="_blank" rel="noopener" data-click="telegram">Telegram</a>` : "", st.whatsapp ? `<a href="https://wa.me/${esc(st.whatsapp)}" target="_blank" rel="noopener" data-click="whatsapp">WhatsApp</a>` : ""].filter(Boolean);
      const form = r.mode === "site" ? `<form class="form" data-kp-form><input name="name" autocomplete="name" placeholder="${esc(t.name)}" maxlength="100"><input name="phone" type="tel" autocomplete="tel" placeholder="${esc(t.phone)}" required maxlength="30"><button class="btn" type="submit" data-click="discuss">${esc(t.discuss)}</button><p class="msg" data-ok="${esc(t.sent)}" data-err="${esc(t.err)}" aria-live="polite"></p></form>` : `<span class="btn">${esc(t.discuss)}</span>`;
      return { dark: true, html: `${head}${ed(r, id, "title", d.title, "h1", "h1", "Починаємо з 50 €")}<div class="end"><div class="chips">${chips(d.chips)}${contacts.map((c) => `<span class="chip">${c}</span>`).join("")}</div>${form}</div>` };
    }
  }
  void n;
  return { dark: false, html: "" };
}

function css(theme: KpTheme): string {
  const ac = theme.kind === "brand" && /^#[0-9a-fA-F]{6}$/.test(theme.accent) ? theme.accent : ALPHA_ACCENT;
  const hf = theme.kind === "brand" && theme.font ? `'${theme.font}','Inter Tight',Onest,sans-serif` : `'Inter Tight',Onest,sans-serif`;
  // sizes in cqw of the 16:9 frame (1cqw = 12.8 px at 1280), never below a readable px size on phones
  return `:root{--ac:${ac};--ink:#0B0D17;--bg:#F4F5F9;--line:#E3E6EE;--mut:#5A6072;--dim:#8A90A2;--hf:${hf}}
*{box-sizing:border-box}html,body{margin:0}body{font-family:Onest,system-ui,sans-serif;color:var(--ink);background:#E9ECF3;-webkit-font-smoothing:antialiased}
.deck{height:100dvh;overflow-y:auto;scroll-snap-type:y mandatory;scroll-behavior:smooth}
.s{min-height:100dvh;scroll-snap-align:start;display:grid;place-items:center;padding:clamp(0px,2vw,28px)}
.f{container-type:inline-size;position:relative;width:min(100%,calc((100dvh - 4vw) * 16 / 9));aspect-ratio:16/9;background:var(--bg);border-radius:14px;overflow:hidden;box-shadow:0 30px 80px -40px rgba(11,13,23,.35)}
.in{position:absolute;inset:0;display:flex;flex-direction:column;padding:5.2cqw 5.6cqw 5.4cqw}
.f.d{background:var(--ink);color:#fff;--mut:#A3AAC0;--line:rgba(255,255,255,.12)}
.k{margin:0 0 1.3cqw;font:600 max(12px,1.15cqw)/1.2 Onest,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:var(--ac)}.f.d .k{color:#8FA6FF}
.h,.h1{font-family:var(--hf);font-weight:600;letter-spacing:-.02em;word-spacing:.08em;margin:0 0 2.6cqw;line-height:1.06}.h{font-size:max(26px,4.7cqw);max-width:92%}.h1{font-size:max(34px,6.8cqw);max-width:88%;line-height:1.02}
mark{white-space:nowrap;background:var(--ac);color:#fff;padding:0 .14em;border-radius:max(6px,.5cqw);-webkit-box-decoration-break:clone;box-decoration-break:clone}
.lead{font-size:max(15px,1.8cqw);line-height:1.5;color:var(--mut);margin:0;max-width:40ch}.lead.sm{font-size:max(15px,1.55cqw)}
.two{display:grid;grid-template-columns:1fr 1.05fr;gap:5cqw;align-items:start;flex:1;min-height:0}.two.mid{align-items:center}.two>.nums{display:flex;flex-direction:column;align-self:stretch}.two>.nums li{flex:1;align-content:center}
.nums,.cols,.lines{list-style:none;margin:0;padding:0}.nums li,.cols li{display:grid;grid-template-columns:6cqw 1fr;gap:1.4cqw;padding:1.7cqw 0;border-top:1px solid var(--line)}.nums li:last-child,.cols li:last-child{border-bottom:1px solid var(--line)}
.n{font:500 max(20px,3cqw)/1 var(--hf);color:var(--ac);letter-spacing:-.02em}
.nums strong,.cols strong,.card strong,.lines strong,.row4 strong{display:block;font:600 max(16px,1.8cqw)/1.25 Onest,sans-serif;margin-bottom:.5cqw}.nums span,.cols span,.card span:not(.no),.lines span,.row4 .ds{display:block;font-size:max(15px,1.36cqw);line-height:1.45;color:var(--mut)}
.cols{display:grid;grid-template-columns:1fr 1fr;column-gap:4.4cqw}.cols li{padding:1.1cqw 0}.cols li:nth-last-child(2):nth-child(odd){border-bottom:1px solid var(--line)}
.grid{display:grid;gap:1.4cqw}.g4{grid-template-columns:repeat(4,1fr)}.g3{grid-template-columns:repeat(3,1fr)}.g2{grid-template-columns:repeat(2,1fr)}.g1{grid-template-columns:1fr;max-width:60%}
.card{background:#fff;border:1px solid var(--line);border-radius:max(14px,1.9cqw);padding:2cqw 2.1cqw;display:flex;flex-direction:column}.no{display:block;font:500 max(13px,1.2cqw) Onest,sans-serif;color:var(--ac);letter-spacing:.06em;margin-bottom:.9cqw}
.fill{flex:1;grid-auto-rows:1fr;align-content:stretch;min-height:0}.fill .card>:nth-child(2){margin-top:auto}.fill .card .no{font:500 max(22px,3cqw)/1 var(--hf);letter-spacing:-.02em}
.map{list-style:none;margin:0;padding:0;flex:1;display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:1fr;column-gap:4cqw}.map.m3{grid-template-columns:repeat(3,1fr)}.map li{display:flex;align-items:center;gap:1.8cqw;border-top:1px solid var(--line)}.map strong{font:600 max(17px,2.2cqw)/1.2 var(--hf);letter-spacing:-.01em}.map .n{min-width:4.4cqw}
.chips{display:flex;flex-wrap:wrap;gap:.9cqw;margin-top:auto}.chip{display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:999px;padding:.8cqw 1.6cqw;font-size:max(14px,1.35cqw);background:rgba(255,255,255,.03)}.f.d .chip{border-color:rgba(255,255,255,.2)}.chip a{color:inherit;text-decoration:none}
.cases .case{display:flex;flex-direction:column;gap:.5cqw;color:inherit;text-decoration:none;background:#fff;border:1px solid var(--line);border-radius:max(12px,1.9cqw);padding:1cqw 1cqw 1.4cqw}.case img{width:100%;height:auto;aspect-ratio:16/10;object-fit:cover;object-position:top;border-radius:max(8px,1.2cqw);background:#E9ECF3;margin-bottom:.6cqw}.case strong{font:600 max(16px,1.7cqw) Onest,sans-serif;padding:0 .4cqw}.case span{font-size:max(14px,1.3cqw);color:var(--mut);padding:0 .4cqw}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;align-self:flex-start;margin-top:auto;padding:max(10px,1.1cqw) max(18px,2.2cqw);border-radius:999px;background:var(--ac);color:#fff;border:0;font:600 max(13px,1.2cqw) Onest,sans-serif;text-decoration:none;cursor:pointer}
.tg{background:#E8ECF7;border-radius:max(14px,2.2cqw);padding:1.8cqw}.tg-h{display:flex;align-items:center;gap:1cqw;padding-bottom:1.3cqw;border-bottom:1px solid rgba(11,13,23,.08);margin-bottom:1.3cqw}.tg-h i{width:max(28px,3cqw);height:max(28px,3cqw);border-radius:50%;background:var(--ac)}.tg-h b{display:block;font-size:max(15px,1.55cqw)}.tg-h span{font-size:max(13px,1.15cqw);color:var(--mut)}
.tg-m{background:#fff;border-radius:max(10px,1.5cqw);padding:1.8cqw 2cqw;font-size:max(15px,1.45cqw);line-height:1.6;position:relative}.tg-m>b{display:block;margin-bottom:.6cqw}.tg-m p{margin:0}.tg-m .lb{color:var(--mut)}.tg-m time{display:block;text-align:right;font-size:max(10px,.9cqw);color:var(--dim)}.tg-n{margin:1.1cqw 0 0;font-size:max(13px,1.1cqw);color:var(--mut)}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:1.4cqw;margin-bottom:1.6cqw}.stats div{background:#fff;border:1px solid var(--line);border-radius:max(12px,1.9cqw);padding:1.4cqw 1.8cqw}.stats b{display:block;font:600 max(28px,3.8cqw)/1.05 var(--hf);color:var(--ac);letter-spacing:-.02em}.stats span{font-size:max(14px,1.3cqw);color:var(--mut)}
.rv blockquote{margin:0;background:#fff;border:1px solid var(--line);border-radius:max(12px,1.9cqw);padding:1.4cqw 1.7cqw;display:flex;flex-direction:column;justify-content:space-between}.rv p{margin:0 0 .8cqw;font-size:max(15px,1.2cqw);line-height:1.5;color:#3A4152}.rv cite{font-style:normal;font-weight:600;font-size:max(15px,1.25cqw)}.rv .tr{border-top:1px dashed var(--line);padding-top:.6cqw;margin:0 0 auto;padding-bottom:.8cqw}.rv .tr small{display:block;font-size:max(12px,.85cqw);color:#8A90A0;margin-bottom:.2cqw}.rv .tr p{margin:0;color:#5B6273;font-size:max(14px,1.08cqw)}
hr{border:0;border-top:1px solid var(--line);margin:0 0 2.6cqw;width:100%}.f.d hr{border-color:rgba(255,255,255,.2)}
.row4{display:grid;grid-template-columns:repeat(4,1fr);gap:2.6cqw;flex:1;align-content:start}.row4{align-content:stretch;margin-bottom:1.6cqw}.row4>div{display:flex;flex-direction:column;border-left:1px solid var(--line);padding-left:1.6cqw}.row4>div:first-child{border-left:0;padding-left:0}.row4>div>strong{margin-top:auto}.big{display:block;font:500 max(30px,5.4cqw)/1 var(--hf);color:var(--ac);letter-spacing:-.02em;word-spacing:.08em;margin-bottom:.6cqw}.unit{display:block;font:600 max(12px,1.05cqw) Onest,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--mut);margin-bottom:1.4cqw}
.sumline{margin-top:auto;border-top:1px solid var(--line);padding-top:1.6cqw;display:flex;align-items:baseline;gap:2cqw}.sumline b{font:500 max(20px,2.6cqw) var(--hf);letter-spacing:-.01em;word-spacing:.08em}.sumline span{font-size:max(15px,1.3cqw);color:var(--mut)}.fine{margin:.8cqw 0 0;font-size:max(13px,1.05cqw);color:var(--dim)}
.sum{font:500 max(48px,8.4cqw)/1 var(--hf);margin:0 0 1.2cqw;letter-spacing:-.03em;word-spacing:.1em}.sub{margin:0;font-size:max(15px,1.6cqw);color:var(--mut);max-width:34ch;line-height:1.5}
.lines li{padding:1.5cqw 0;border-top:1px solid var(--line)}.lines li:last-child{border-bottom:1px solid var(--line)}.f.d .lines strong{font-size:max(16px,1.75cqw)}
.form{display:grid;grid-template-columns:1fr 1fr auto;gap:1cqw;margin-top:1.6cqw;max-width:70%}.form input{padding:max(10px,1.05cqw) max(14px,1.4cqw);border-radius:999px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.06);color:#fff;font:max(13px,1.15cqw) Onest,sans-serif}.form input::placeholder{color:#A3AAC0}.form .btn{margin:0}.form .msg{grid-column:1/-1;margin:0;color:#8FA6FF;font-size:max(12px,1.05cqw)}
.ft{position:absolute;left:5.6cqw;right:5.6cqw;bottom:2.4cqw;display:flex;justify-content:space-between;font-size:max(12px,1.05cqw);color:var(--dim);z-index:1}.f.d .ft{color:#8A90A8}
/* dark slides: the site's pixel band, dissolving upwards from the bottom edge */
.f.d:after{content:"";position:absolute;left:0;right:0;bottom:0;height:6cqw;background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='96' shape-rendering='crispEdges'%3E%3Cpath fill='%232B54FF' d='M48 0h16v16h-16zM80 0h16v16h-16zM96 0h16v16h-16zM112 0h16v16h-16zM256 0h16v16h-16zM304 0h16v16h-16zM16 16h16v16h-16zM80 16h32v16h-32zM224 16h16v16h-16zM0 32h16v16h-16zM16 32h32v16h-32zM96 32h16v16h-16zM144 32h16v16h-16zM176 32h16v16h-16zM192 32h16v16h-16zM256 32h16v16h-16zM272 32h48v16h-48zM0 48h64v16h-64zM64 48h32v16h-32zM128 48h32v16h-32zM176 48h144v16h-144zM0 64h320v16h-320zM0 80h320v16h-320z'/%3E%3C/svg%3E") repeat-x left bottom/auto 100%;opacity:.13;pointer-events:none}
.f.d .in{padding-bottom:7cqw}.f.d .lines li{padding:1.15cqw 0}.f.d .lines strong{margin:0}
/* cover: the idea on the left, the closest case in a browser frame on the right */
.cov{display:flex;flex-direction:column;flex:1;min-height:0}.cov-t{display:flex;flex-direction:column;flex:1}.cov.has{display:grid;grid-template-columns:1.12fr 1fr;gap:4cqw;align-items:stretch}.cov.has .h1{font-size:max(32px,5.4cqw);max-width:none}
.shot{margin:0;align-self:center;background:#fff;border-radius:max(10px,1.2cqw);overflow:hidden;box-shadow:0 2.4cqw 5cqw -1.6cqw rgba(0,0,0,.55);transform:rotate(-1.2deg)}.bar3{display:flex;align-items:center;gap:.5cqw;padding:.9cqw 1.1cqw;background:#EEF0F5}.bar3 i{width:max(7px,.75cqw);height:max(7px,.75cqw);border-radius:50%;background:#D3D7E2}.bar3 i:first-child{background:#FF6159}.bar3 i:nth-child(2){background:#FFBD2E}.bar3 i:nth-child(3){background:#28C941}.bar3:after{content:"";margin-left:1cqw;height:max(12px,1.3cqw);background:#fff;border-radius:999px;flex:1}
.shot img{display:block;width:100%;height:auto;aspect-ratio:16/10;object-fit:cover;object-position:top}.shot figcaption{padding:.8cqw 1.2cqw;font-size:max(11px,.95cqw);color:#5A6072;background:#fff}
.end{margin-top:auto;display:flex;flex-direction:column;gap:1.8cqw;align-items:flex-start}.end .chips{margin:0}.end .btn{margin:0}
.bar{position:fixed;left:0;top:0;height:3px;background:var(--ac);width:0;z-index:5;transition:width .25s}
@media screen and (max-width:760px){.s{display:block;min-height:auto;padding:10px}.deck{scroll-snap-type:none;height:auto}.f{aspect-ratio:auto;width:100%;min-height:0}.in{position:static;padding:28px 20px 56px}.f.d .in{padding-bottom:84px}.f.d:after{height:56px}.two,.g4,.g3,.g2,.stats,.row4,.cols,.form,.map,.map.m3,.cov.has{grid-template-columns:1fr}.g1{max-width:none}.form{max-width:none}.h1,.h,.cov.has .h1{max-width:none}.h{font-size:30px}.h1,.cov.has .h1{font-size:38px}.fill,.map{grid-auto-rows:auto}.fill .card>:nth-child(2){margin-top:0}.fill .card .no{font-size:24px}.row4>div{border-left:0;padding-left:0}.row4>div>strong{margin-top:10px}.two>.nums li{flex:none}.tg-n,.fine,.tg-h span,.shot figcaption,.rv .tr small,.case span,.stats span,.rv .tr p{font-size:15px}.map .n{min-width:44px}.card{padding:18px 20px}.map li{padding:14px 0}.row4{gap:22px}.stats{gap:10px}.shot{transform:none;margin-top:24px}.cov-t .chips{margin-top:24px}body{font-size:16px}.lead,.lead.sm,.nums span,.cols span,.card span:not(.no),.lines span,.row4 .ds,.rv p,.tg-m,.sub,.sumline span{font-size:16px}.nums strong,.cols strong,.card strong,.lines strong,.row4 strong,.map strong{font-size:18px}.chip{font-size:15px}.ft{position:static;padding:0 20px 18px}.f.d .ft{position:relative}.f>.chips{margin-top:24px}.btn{margin-top:18px}.nums li,.cols li{grid-template-columns:44px 1fr}.btn,.form input,a.chip{min-height:48px;font-size:16px}a.chip{padding:0 18px}.chip:has(>a[data-click="phone"]){padding-top:0;padding-bottom:0}a[data-click="phone"]{display:inline-flex;align-items:center;min-height:44px}}
@media print{@page{size:1280px 720px;margin:0}body{background:#fff}.deck{height:auto;overflow:visible}.s{display:block;min-height:0;padding:0;break-after:page;page-break-after:always}.f{width:1280px;height:720px;border-radius:0;box-shadow:none;break-inside:avoid}.bar{display:none}}
${""}`;
}
const EDIT_CSS = `[contenteditable]{outline:none;border-radius:4px;transition:box-shadow .15s}[contenteditable]:hover{box-shadow:0 0 0 2px rgba(43,84,255,.25)}[contenteditable]:focus{box-shadow:0 0 0 2px var(--ac)}.ph:empty:before{content:attr(data-ph);color:#B4B9C8}.f.d .ph:empty:before{color:#4C5368}span.ph:empty,strong.ph:empty,b.ph:empty{display:inline-block;min-width:3ch}.s{min-height:0;padding:0}.f{width:100%;box-shadow:none;border-radius:0}body{background:transparent}.deck{height:auto;overflow:visible}`;
const EDIT_JS = `(function(){function send(el){parent.postMessage({kp:'edit',s:el.dataset.s,f:el.dataset.f,v:el.innerText},'*')}
document.addEventListener('focusout',function(e){var el=e.target;if(el&&el.dataset&&el.dataset.f&&el.dataset.v!==el.innerText){send(el)}});
document.addEventListener('focusin',function(e){var el=e.target;if(el&&el.dataset&&el.dataset.f)el.dataset.v=el.innerText});
document.addEventListener('keydown',function(e){var el=e.target;if(e.key==='Enter'&&!e.shiftKey&&el.dataset&&el.dataset.f){e.preventDefault();el.blur()}if(e.key==='Escape'&&el.dataset&&el.dataset.f){el.innerText=el.dataset.v||'';el.blur()}});
document.addEventListener('click',function(e){var a=e.target.closest('a');if(a)e.preventDefault()});})();`;

// the page script on the site: keys, progress, tracking to the SITE's /api/kp-track only (never the CRM)
const SITE_JS = (slug: string, keys: string[]) => `(function(){var K=${JSON.stringify(slug)},S=${JSON.stringify(keys)},d=document.querySelector('.deck'),ss=[].slice.call(document.querySelectorAll('.s')),bar=document.querySelector('.bar'),cur=0,t0=Date.now(),sid=Math.random().toString(36).slice(2,12),dev=/Mobi|Android|iPhone/i.test(navigator.userAgent)?'mobile':'desktop';
function send(o){try{o.k=K;o.sid=sid;o.dev=dev;fetch('/api/kp-track',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(o),keepalive:true,credentials:'omit'}).catch(function(){})}catch(e){}}
function leave(){var sec=Math.round((Date.now()-t0)/1000);if(sec>0)send({ev:'slide',i:cur+1,key:S[cur],sec:sec});t0=Date.now()}
function show(i){if(i===cur)return;leave();cur=i;bar.style.width=((i+1)/ss.length*100)+'%'}
var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting&&e.intersectionRatio>=.55)show(ss.indexOf(e.target))})},{root:window.innerWidth>760?d:null,threshold:[.55]});ss.forEach(function(s){io.observe(s)});
bar.style.width=(1/ss.length*100)+'%';send({ev:'open',n:ss.length});
document.addEventListener('keydown',function(e){var k=e.key;if(e.target.tagName==='INPUT')return;if(k==='ArrowDown'||k==='ArrowRight'||k==='PageDown'||k===' '){e.preventDefault();go(cur+1)}else if(k==='ArrowUp'||k==='ArrowLeft'||k==='PageUp'){e.preventDefault();go(cur-1)}else if(k==='Home'){go(0)}else if(k==='End'){go(ss.length-1)}});
function go(i){i=Math.max(0,Math.min(ss.length-1,i));ss[i].scrollIntoView({behavior:'smooth'})}
document.addEventListener('click',function(e){var a=e.target.closest('[data-click]');if(a&&a.getAttribute('data-click')!=='discuss')send({ev:'click',target:a.getAttribute('data-click'),i:cur+1})});
document.addEventListener('visibilitychange',function(){if(document.visibilityState==='hidden')leave()});
var f=document.querySelector('[data-kp-form]');if(f)f.addEventListener('submit',function(e){e.preventDefault();var m=f.querySelector('.msg'),ph=f.phone.value.trim();if(!ph)return;send({ev:'click',target:'discuss',i:cur+1});
fetch('/api/lead',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'lead',form:'kp',source:'КП',page:'/kp',service:'КП',phone:ph,name:f.name.value.trim(),channel:'phone',kp_id:K.slice(0,24),lead_id:'kp-'+K.slice(0,24),utm_source:'kp',utm_medium:'proposal',utm_content:K.slice(0,12)})}).then(function(r){m.textContent=r.ok?m.dataset.ok:m.dataset.err;if(r.ok)f.reset()}).catch(function(){m.textContent=m.dataset.err})});})();`;

export type RenderOpts = { mode?: RenderMode; doc?: KpDoc | null; ctx?: DeckCtx; only?: string };
/** the deck of a lead: stored owner state merged over the AI version */
export function deckOf(i: KpInput, o: { doc?: KpDoc | null; ctx?: DeckCtx } = {}) { return mergeDeck(o.doc ?? null, aiDeck(i, o.ctx)); }

/** the slides that go to the page (keys = tracking keys: «price» stays «price» for kp.price_viewed) */
export function buildSlides(i: KpInput, o: RenderOpts = {}): { key: SlideType; id: string; dark: boolean; html: string; foot?: string }[] {
  const m = deckOf(i, o);
  const r: R = { mode: o.mode ?? "site", lang: i.lang, t: L[i.lang], client: kpTitle(i.lead), settings: i.settings, all: m.slides, slug: i.slug, approved: o.ctx?.approved };
  // one slide (the editor) — also an empty / switched-off one; never on the site
  const list = o.only && o.mode !== "site" ? m.slides.filter((s) => s.id === o.only) : visibleSlides(m.slides);
  return list.map((s, n) => ({ key: s.type, id: s.id, ...slideHtml(s, r, n) }));
}

/** the whole static page — one file, no CRM address, no lead id, no CRM field names */
export function renderKpHtml(i: KpInput, o: RenderOpts & { preview?: boolean } = {}): string {
  const mode: RenderMode = o.mode ?? (o.preview ? "preview" : "site");
  const m = deckOf(i, o);
  const slides = buildSlides(i, { ...o, mode });
  const t = L[i.lang];
  const client = kpTitle(i.lead);
  const visible = visibleSlides(m.slides);
  const title = `${t.forKp} ${client} — AlphaDigital`;
  const font = m.theme.kind === "brand" && m.theme.font ? `&family=${encodeURIComponent(m.theme.font).replace(/%20/g, "+")}:wght@500;600` : "";
  const body = slides.map((s) => {
    const n = visible.findIndex((v) => v.id === s.id) + 1;
    return `<section class="s" data-key="${s.key}" aria-label="${esc(t.slide)} ${n || ""}"><div class="f${s.dark ? " d" : ""}"><div class="in">${s.html}</div><div class="ft">${s.foot || `<span>${esc(client)} · ${esc(t.site)}</span>`}<span>${n ? pad2(n) : "—"}</span></div></div></section>`;
  }).join("\n");
  const script = mode === "site" ? `<script>${SITE_JS(i.slug, slides.map((s) => s.key))}</script>` : mode === "edit" ? `<script>${EDIT_JS}</script>` : mode === "print" ? `<script>addEventListener('load',function(){setTimeout(function(){print()},400)})</script>` : "";
  return `<!doctype html><html lang="${i.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title><meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer"><meta name="theme-color" content="#0B0D17">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600&family=Inter+Tight:wght@500;600${font}&display=swap"><style>${css(m.theme)}${mode === "edit" ? EDIT_CSS : ""}</style></head>
<body>${mode === "site" ? `<div class="bar"></div>` : ""}<main class="deck">${body}</main>
${script}</body></html>`;
}
