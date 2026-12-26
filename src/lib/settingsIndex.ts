// «Налаштування» grouped by themes (night 17.12, block 10). Pure: the groups, what lives in each (the same editors and
// the same Setting keys as before — nothing is removed or renamed), hints and a search over them.
export type SettingsTab = "stages" | "fields" | "close" | "processes" | "tasks" | "access";
export type GroupKey = "funnels" | "fields" | "sources" | "integrations" | "comms" | "money" | "team" | "service";

export const GROUPS: { key: GroupKey; label: string; hint: string; ownerOnly?: boolean }[] = [
  { key: "funnels", label: "Воронки й стадії", hint: "Воронки, стадії та кроки, виграш і програш, бізнес-процеси, автозадачі" },
  { key: "fields", label: "Поля картки", hint: "Які поля й блоки видно в картці ліда, бюджет → сума" },
  { key: "sources", label: "Джерела й реклама", hint: "Назви джерел, повторні звернення, витрати реклами", ownerOnly: true },
  { key: "integrations", label: "Інтеграції", hint: "GA4, Search Console, Clarity, Facebook — оновити все зараз", ownerOnly: true },
  { key: "comms", label: "Зв'язок і КП", hint: "Шаблони повідомлень, КП-презентація, месенджери, розмови", ownerOnly: true },
  { key: "money", label: "Податки й гроші", hint: "ФОП, рахунки, податки — живуть в «Обліку»" },
  { key: "team", label: "Команда і доступ", hint: "Користувачі, ролі, сховані сторінки", ownerOnly: true },
  { key: "service", label: "Службове", hint: "Невідомі й старі стадії, скидання до стандартних", ownerOnly: false },
];

/** the tabs of a group (a group without tabs shows its blocks directly) */
export const GROUP_TABS: Record<GroupKey, SettingsTab[]> = {
  funnels: ["stages", "close", "processes", "tasks"], fields: ["fields"], sources: [], integrations: [], comms: [], money: [], team: ["access"], service: [],
};

export type SettingsItem = { id: string; group: GroupKey; tab?: SettingsTab; title: string; hint: string; words: string; href?: string; advanced?: boolean; ownerOnly?: boolean };

export const ITEMS: SettingsItem[] = [
  { id: "funnels", group: "funnels", title: "Воронки", hint: "Назва, нова воронка, оплати в угодах, сповіщення, перенести лідів", words: "воронка оплати дзвіночок сповіщення перенести" },
  { id: "stages", group: "funnels", tab: "stages", title: "Стадії", hint: "Порядок, колір, «Угода», «Етап» / «Обхід», кроки стадії, стандартні стадії", words: "стадія етап обхід кроки колір кп інвойс попередньо погоджено" },
  { id: "close", group: "funnels", tab: "close", title: "Виграш і програш", hint: "Причини, обовʼязкові поля при закритті", words: "виграш програш причина закриття" },
  { id: "processes", group: "funnels", tab: "processes", title: "Бізнес-процеси", hint: "Передача угоди в іншу воронку і правила полів", words: "передача процес операційка підписка апсейл" },
  { id: "tasks", group: "funnels", tab: "tasks", title: "Задачі", hint: "Відповідальні, автозадачі на стадіях, шаблони задач", words: "задача автозадача шаблон відповідальний нагадування" },
  { id: "fields", group: "fields", tab: "fields", title: "Поля картки", hint: "Додати / сховати поле, блоки, порядок; «Де побачили», «Місто / гео» прибираються тут", words: "поле картка блок де побачили місто гео коментар джерело" },
  { id: "budget", group: "fields", title: "Бюджет → Сума", hint: "Заповнити «Суму» з тексту бюджету з форми", words: "бюджет сума", ownerOnly: true },
  { id: "sourceRename", group: "sources", title: "Назви джерел", hint: "Перейменувати джерело в усіх лідах", words: "джерело перейменувати контекст таргет сайт", ownerOnly: true },
  { id: "duplicates", group: "sources", title: "Повторні звернення", hint: "Автоматичні дублі: одна людина — один лід", words: "дубль повторна заявка", ownerOnly: true },
  { id: "gadsCash", group: "sources", title: "Google Ads → кешфлоу", hint: "Витрати Google Ads у кешфлоу (вимкнено за замовчуванням)", words: "google ads витрати кешфлоу рахунок реклама", ownerOnly: true },
  { id: "ads", group: "sources", title: "Реклама (кампанії, ключі, таблиці)", hint: "Сторінка «Реклама» → її налаштування", words: "реклама google ads facebook таблиця кампанія", href: "/ads" },
  { id: "ownerBot", group: "integrations", title: "Бот (AI-бот власника)", hint: "Токен, тестовий режим, люди бота, події: зустрічі, задачі, ранковий план", words: "бот telegram телеграм токен нагадування зустріч план черга outbox", ownerOnly: true },
  { id: "sync", group: "integrations", title: "Оновити всі звіти", hint: "Search Console, GA4, Clarity, Facebook — те саме, що роблять щоденні запуски", words: "ga4 seo clarity facebook синхронізація оновити", ownerOnly: true },
  { id: "site", group: "integrations", title: "Сайт (GA4)", hint: "Звіт сайту і відповідність заявок GA4", words: "ga4 сайт аналітика gtm", href: "/site" },
  { id: "seo", group: "integrations", title: "SEO (Search Console)", hint: "Пошукові запити й сторінки", words: "seo search console", href: "/seo" },
  { id: "contactTemplates", group: "comms", title: "Шаблони повідомлень", hint: "uk і pl: перше повідомлення, зустріч, КП, оплата; {ім'я} і {посилання на КП}", words: "шаблон повідомлення whatsapp telegram viber написати польська нагадування оплата кп", ownerOnly: true },
  { id: "kp", group: "comms", title: "КП-презентація", hint: "Стадія «КП», термін дії, ціни «від …», обов'язкові дані", words: "кп комерційна пропозиція презентація pin термін", ownerOnly: true },
  { id: "messengers", group: "comms", title: "Месенджери", hint: "Акаунти Telegram і WhatsApp, хто бачить переписку", words: "месенджер telegram whatsapp акаунт worker чат", href: "/settings/messengers", ownerOnly: true },
  { id: "taxes", group: "money", title: "Податки ФОП", hint: "Податки за місяць, суми бухгалтера, «Сплачено»", words: "податок фоп єсв бухгалтер", href: "/pnl/taxes" },
  { id: "accounts", group: "money", title: "Рахунки й ФОП", hint: "Рахунки, ФОП, групи, початок місяця", words: "рахунок фоп банк валюта", href: "/pnl/accounts" },
  { id: "team", group: "money", title: "Команда й ставки", hint: "Люди, ролі, оплата", words: "команда ставка зарплата", href: "/pnl/team" },
  { id: "access", group: "team", tab: "access", title: "Доступи", hint: "Користувачі, ролі, права на воронки, сховані сторінки", words: "доступ роль користувач пароль сторінки", ownerOnly: true },
  { id: "unknown", group: "funnels", tab: "stages", title: "Невідомі стадії", hint: "Ліди зі стадіями, яких немає у воронці — перенести (зʼявляється, лише коли такі є)", words: "невідома стадія" },
  { id: "legacy", group: "service", title: "Старі стадії", hint: "Перенесення лідів зі старих назв стадій", words: "стара стадія міграція", advanced: true },
  { id: "reset", group: "service", title: "Скинути до стандартних", hint: "Повернути стандартні стадії й причини першої воронки", words: "скинути стандартні", advanced: true },
];

const norm = (s: string) => s.toLowerCase().replace(/[ʼ'’]/g, "").replace(/ё/g, "е");

/** search over titles, hints and words; every word of the query must match */
export function searchSettings(q: string, owner: boolean): SettingsItem[] {
  const parts = norm(q).split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  return ITEMS.filter((it) => (owner || !it.ownerOnly) && parts.every((p) => norm(`${it.title} ${it.hint} ${it.words} ${GROUPS.find((g) => g.key === it.group)!.label}`).includes(p)));
}

export const groupOfTab = (t: SettingsTab): GroupKey => (Object.entries(GROUP_TABS).find(([, tabs]) => tabs.includes(t))?.[0] ?? "funnels") as GroupKey;
export const TAB_LABEL: Record<SettingsTab, string> = { stages: "Стадії", fields: "Поля картки", close: "Виграш і програш", processes: "Бізнес-процеси", tasks: "Задачі", access: "Доступи" };
