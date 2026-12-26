// «Шаблон КП» → заготовки для 5 типів сайту (рішення власника 26.12.2026), uk і pl. Заготовка — основа КП, коли в розмові
// чогось немає: заголовок-ідея, абзац про аудиторію, 3 кроки, типові блоки з описами, «що входить», термін за замовчуванням.
// AI-бот отримує заготовку в transcript.ready (kpPreset) і підлаштовує її під розмову; те, що прийшло з розбору (kpDraft), важливіше.
// «Що входить» і терміни — з таблиці цін сайту (alphadigitalua.com/prices); для багатомовного — 5–7 днів (рішення власника 26.12.2026). Власник редагує все в Налаштування → «Зв'язок і КП» → «Шаблон КП».
// Формат як у kpDraft: списки — «пункт — опис | пункт — опис».

export const PRESET_TYPES = ["landing", "card", "corporate", "shop", "multilingual"] as const;
export type PresetType = (typeof PRESET_TYPES)[number];
export const PRESET_LANGS = ["uk", "pl"] as const;
export type PresetLang = (typeof PRESET_LANGS)[number];
// days — термін (верхня межа, днів); daysMin — нижня межа діапазону «5–7 днів» (null — показувати «до N днів»)
export type KpPreset = { headline: string; audience: string; steps: string; blocks: string; includes: string; days: number | null; daysMin?: number | null };
export type PresetOverrides = Partial<Record<PresetType, Partial<Record<PresetLang, Partial<KpPreset>>>>>;
export const PRESET_FIELDS = ["headline", "audience", "steps", "blocks", "includes", "days"] as const;

export const PRESET_LABEL: Record<PresetType, string> = { landing: "Лендинг", card: "Сайт-візитка", corporate: "Корпоративний", shop: "Інтернет-магазин", multilingual: "Багатомовний" };

export const DEFAULT_PRESETS: Record<PresetType, Record<PresetLang, KpPreset>> = {
  landing: {
    uk: {
      headline: "Сайт, що ловить момент і перетворює увагу на заявку",
      audience: "Для людей, які прийшли з реклами чи пошуку і за кілька секунд вирішують, чи залишитися. Перший екран одразу каже, що ви пропонуєте і чому вам можна довіряти, а кнопка заявки завжди під рукою.",
      steps: "Бачить — зрозуміла пропозиція на першому екрані | Довіряє — роботи, відгуки, відповіді на питання | Залишає заявку — коротка форма, заявка одразу в Telegram",
      blocks: "Перший екран — пропозиція, головна вигода і кнопка заявки | Послуги — що саме ви робите, коротко і зрозуміло | Переваги — чому обирають вас | Роботи — приклади з фото | Відгуки — слова клієнтів | Питання й відповіді — знімаємо сумніви ще до дзвінка | Форма заявки — ім'я і телефон, без зайвих полів",
      includes: "Структура, яка продає | Тексти пишемо ми | Telegram-бот для заявок | Адмінка для зміни текстів | Готовий під рекламу",
      days: 3,
    },
    pl: {
      headline: "Strona, która łapie moment i zamienia uwagę w zgłoszenie",
      audience: "Dla osób, które trafiają z reklamy lub wyszukiwarki i w kilka sekund decydują, czy zostać. Pierwszy ekran od razu mówi, co oferujesz i dlaczego warto Ci zaufać, a przycisk zgłoszenia jest zawsze pod ręką.",
      steps: "Widzi — jasna oferta na pierwszym ekranie | Ufa — realizacje, opinie, odpowiedzi na pytania | Zostawia zgłoszenie — krótki formularz, zgłoszenie od razu na Telegram",
      blocks: "Pierwszy ekran — oferta, główna korzyść i przycisk zgłoszenia | Usługi — co dokładnie robisz, krótko i jasno | Zalety — dlaczego klienci wybierają właśnie Ciebie | Realizacje — przykłady ze zdjęciami | Opinie — słowa klientów | Pytania i odpowiedzi — rozwiewamy wątpliwości jeszcze przed telefonem | Formularz — imię i telefon, bez zbędnych pól",
      includes: "Sprzedażowa struktura | Teksty piszemy my | Bot Telegram do zgłoszeń | Panel admina do zmiany tekstów | Gotowy pod reklamy",
      days: 3,
    },
  },
  card: {
    uk: {
      headline: "Одна сторінка, після якої вам пишуть, а не гортають далі",
      audience: "Для тих, хто вже чув про вас від знайомих, побачив в Instagram чи на Google Картах і хоче перевірити: хто ви, що робите і як з вами зв'язатися. Сторінка відповідає на ці питання за пів хвилини.",
      steps: "Знайомиться — хто ви і що робите | Перевіряє — послуги, фото, відгуки | Пише — форма, телефон або Telegram в один дотик",
      blocks: "Перший екран — хто ви і чим корисні | Послуги — короткий перелік | Про вас — кілька речень і фото | Відгуки — слова клієнтів | Контакти — адреса, телефон, месенджери, карта | Форма заявки — заявка одразу в Telegram",
      includes: "Одна сторінка: послуги, контакти, форма заявки | Адаптація під телефон | Заявки в Telegram",
      days: 3,
    },
    pl: {
      headline: "Jedna strona, po której klienci piszą, a nie przewijają dalej",
      audience: "Dla osób, które słyszały o Tobie od znajomych, zobaczyły Cię na Instagramie lub w Mapach Google i chcą sprawdzić: kim jesteś, co robisz i jak się skontaktować. Strona odpowiada na te pytania w pół minuty.",
      steps: "Poznaje — kim jesteś i co robisz | Sprawdza — usługi, zdjęcia, opinie | Pisze — formularz, telefon lub Telegram jednym dotknięciem",
      blocks: "Pierwszy ekran — kim jesteś i w czym pomagasz | Usługi — krótka lista | O Tobie — kilka zdań i zdjęcie | Opinie — słowa klientów | Kontakt — adres, telefon, komunikatory, mapa | Formularz — zgłoszenie od razu na Telegram",
      includes: "Jedna strona: usługi, kontakt, formularz | Wersja mobilna | Zgłoszenia na Telegram",
      days: 3,
    },
  },
  corporate: {
    uk: {
      headline: "Сайт, який говорить за компанію, поки ви працюєте",
      audience: "Для клієнтів і партнерів, які порівнюють кількох підрядників і шукають, кому довірити замовлення. Їм важливо швидко знайти свою послугу, побачити виконані роботи і зрозуміти, з ким матимуть справу.",
      steps: "Знаходить — окрема сторінка під кожну послугу в Google | Порівнює — кейси, досвід, команда | Звертається — заявка з будь-якої сторінки",
      blocks: "Головна — хто ви, ключові послуги і цифри | Послуги — окрема сторінка під кожну | Про компанію — історія, команда, підхід | Кейси — виконані проєкти з фото | Відгуки — слова клієнтів і партнерів | Контакти — адреса, телефон, карта, форма",
      includes: "Сторінка під кожну послугу | Про компанію, кейси, контакти | Базове SEO для кожної сторінки",
      days: 5,
    },
    pl: {
      headline: "Strona, która mówi za firmę, kiedy Ty pracujesz",
      audience: "Dla klientów i partnerów, którzy porównują kilku wykonawców i szukają, komu powierzyć zlecenie. Chcą szybko znaleźć swoją usługę, zobaczyć zrealizowane prace i zrozumieć, z kim będą współpracować.",
      steps: "Znajduje — osobna podstrona dla każdej usługi w Google | Porównuje — realizacje, doświadczenie, zespół | Kontaktuje się — zgłoszenie z każdej podstrony",
      blocks: "Strona główna — kim jesteście, kluczowe usługi i liczby | Usługi — osobna podstrona dla każdej | O firmie — historia, zespół, podejście | Realizacje — projekty ze zdjęciami | Opinie — słowa klientów i partnerów | Kontakt — adres, telefon, mapa, formularz",
      includes: "Podstrona dla każdej usługi | O firmie, realizacje, kontakt | Podstawowe SEO każdej podstrony",
      days: 5,
    },
  },
  shop: {
    uk: {
      headline: "Магазин, де від «подобається» до «замовив» — кілька дотиків",
      audience: "Для покупців, які гортають з телефона, порівнюють ціни і хочуть замовити без дзвінків і переписок. Їм потрібні зрозумілі фото, фільтри, ціна одразу і просте оформлення.",
      steps: "Обирає — каталог з фото, цінами і фільтрами | Кладе в кошик — розмір, кількість, без реєстрації | Замовляє — оплата онлайн, замовлення одразу в Telegram",
      blocks: "Головна — новинки, хіти, головні категорії | Каталог — фільтри за ціною, розміром, категорією | Картка товару — фото, ціна, опис, кнопка «У кошик» | Кошик і оформлення — кілька полів, вибір доставки й оплати | Доставка й оплата — умови простими словами | Контакти — телефон, месенджери",
      includes: "Каталог і фільтри | Кошик | Оплата онлайн | Доставка Новою поштою | Замовлення в Telegram",
      days: 7,
    },
    pl: {
      headline: "Sklep, w którym od „podoba mi się” do „zamówione” dzieli kilka dotknięć",
      audience: "Dla kupujących, którzy przeglądają ofertę na telefonie, porównują ceny i chcą zamówić bez telefonów i wiadomości. Potrzebują czytelnych zdjęć, filtrów, ceny od razu i prostego zamówienia.",
      steps: "Wybiera — katalog ze zdjęciami, cenami i filtrami | Dodaje do koszyka — rozmiar, ilość, bez rejestracji | Zamawia — płatność online, zamówienie od razu na Telegram",
      blocks: "Strona główna — nowości, bestsellery, główne kategorie | Katalog — filtry według ceny, rozmiaru, kategorii | Karta produktu — zdjęcia, cena, opis, przycisk „Do koszyka” | Koszyk i zamówienie — kilka pól, wybór dostawy i płatności | Dostawa i płatność — warunki prostym językiem | Kontakt — telefon, komunikatory",
      includes: "Katalog z filtrami | Koszyk | Płatności online | Zamówienia na Telegram",
      days: 7,
    },
  },
  multilingual: {
    uk: {
      headline: "Один сайт — і кожен клієнт читає вас своєю мовою",
      audience: "Для клієнтів з різних країн, які більше довіряють, коли бачать сайт рідною мовою. Кожна мова має окрему адресу, тож сайт знаходять у Google в кожній країні, а не лише вдома.",
      steps: "Знаходить — окрема адреса для кожної мови в Google | Читає — тексти й інтерфейс своєю мовою | Звертається — форма і контакти тією ж мовою",
      blocks: "Перший екран — пропозиція мовою відвідувача | Послуги — для кожного ринку | Про компанію — досвід і географія роботи | Відгуки — клієнтів з різних країн | Контакти — телефони, месенджери, форма | Перемикач мов — на кожній сторінці",
      includes: "Окрема адреса для кожної мови | Перемикач мов | Переклад інтерфейсу",
      days: 7,
      daysMin: 5,
    },
    pl: {
      headline: "Jedna strona — i każdy klient czyta Cię w swoim języku",
      audience: "Dla klientów z różnych krajów, którzy bardziej ufają, gdy widzą stronę w swoim języku. Każdy język ma osobny adres, więc strona jest widoczna w Google w każdym kraju, nie tylko w Polsce.",
      steps: "Znajduje — osobny adres dla każdego języka w Google | Czyta — teksty i interfejs w swoim języku | Kontaktuje się — formularz i kontakt w tym samym języku",
      blocks: "Pierwszy ekran — oferta w języku odwiedzającego | Usługi — dla każdego rynku | O firmie — doświadczenie i zasięg działania | Opinie — klientów z różnych krajów | Kontakt — telefony, komunikatory, formularz | Przełącznik języków — na każdej podstronie",
      includes: "Osobny adres dla każdego języka | Przełącznik języków | Tłumaczenie interfejsu",
      days: 7,
      daysMin: 5,
    },
  },
};

/** which preset fits the lead: the site type named in the lead / analysis first, else several languages → multilingual, else landing */
export function presetTypeOf(siteType: string, languages: string[] = []): PresetType {
  const t = siteType.toLowerCase();
  if (/візитк|визитк|wizytówk|business card/.test(t)) return "card";
  if (/магазин|shop|sklep|store/.test(t)) return "shop";
  if (/багатомов|многояз|wielojęz|multiling/.test(t)) return "multilingual";
  if (/корпор|firmow|corporate/.test(t)) return "corporate";
  if (/ленд|landing/.test(t)) return "landing";
  if (languages.length > 1) return "multilingual";
  return "landing";
}

/** the preset for a type and КП language (uk / pl; ru → uk, en → none) with the owner's edits on top */
/** термін типу сайту, як на alphadigitalua.com/prices (візитка й лендинг 3, корпоративний 5, магазин 7, багатомовний 5–7 днів);
 * власник може змінити його в «Шаблоні КП» (uk / pl) — це теж підтверджений термін. Для en — як для uk. */
export function siteTerm(type: PresetType, lang: string, over: PresetOverrides = {}): { min: number; max: number } | null {
  const p = presetFor(type, lang === "pl" ? "pl" : "uk", over);
  if (!p?.days) return null;
  return { min: p.daysMin && p.daysMin < p.days ? p.daysMin : p.days, max: p.days };
}

export function presetFor(type: PresetType, lang: string, over: PresetOverrides = {}): KpPreset | null {
  const pl: PresetLang | null = lang === "pl" ? "pl" : lang === "uk" || lang === "ru" ? "uk" : null;
  if (!pl) return null;
  const o = over[type]?.[pl] ?? {};
  const base = DEFAULT_PRESETS[type][pl];
  return { ...base, ...Object.fromEntries(Object.entries(o).filter(([k, v]) => k === "days" || k === "daysMin" ? v === null || typeof v === "number" : typeof v === "string" && v.trim())) } as KpPreset;
}

/** settings: keep only known types / languages / fields, trimmed; days 1–90 or null */
export function normalizePresets(raw: unknown): PresetOverrides {
  const out: PresetOverrides = {};
  if (!raw || typeof raw !== "object") return out;
  for (const t of PRESET_TYPES) {
    const byLang = (raw as Record<string, unknown>)[t];
    if (!byLang || typeof byLang !== "object") continue;
    for (const l of PRESET_LANGS) {
      const p = (byLang as Record<string, unknown>)[l];
      if (!p || typeof p !== "object") continue;
      const r: Partial<KpPreset> = {};
      for (const f of ["headline", "audience", "steps", "blocks", "includes"] as const) {
        const v = (p as Record<string, unknown>)[f];
        if (typeof v === "string" && v.trim()) r[f] = v.trim().slice(0, f === "headline" ? 160 : 1500);
      }
      const d = (p as Record<string, unknown>).days;
      if (d === null || d === "") { r.days = null; r.daysMin = null; }
      else if (d !== undefined && Number.isInteger(Number(d)) && Number(d) >= 1 && Number(d) <= 90) {
        r.days = Number(d);
        const lo = (p as Record<string, unknown>).daysMin;
        r.daysMin = lo !== undefined && lo !== null && Number.isInteger(Number(lo)) && Number(lo) >= 1 && Number(lo) < r.days ? Number(lo) : null;
      }
      if (Object.keys(r).length) (out[t] ??= {})[l] = r;
    }
  }
  return out;
}
