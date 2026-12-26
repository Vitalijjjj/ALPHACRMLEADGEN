// Contact buttons of the lead card: Telegram, WhatsApp, Viber, «Подзвонити». Pure: links, first-message templates, labels.
// The buttons open the desktop / phone app with a ready text — the CRM itself never sends anything.

export const CONTACT_CHANNELS = ["telegram", "whatsapp", "viber", "call"] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];

/** what the click is written as (LeadAction kind + the timeline note) */
export const CONTACT_ACTION: Record<ContactChannel, { kind: "wrote_telegram" | "wrote_whatsapp" | "wrote_viber" | "called"; label: string }> = {
  telegram: { kind: "wrote_telegram", label: "Написав у Telegram" },
  whatsapp: { kind: "wrote_whatsapp", label: "Написав у WhatsApp" },
  viber: { kind: "wrote_viber", label: "Написав у Viber" },
  call: { kind: "called", label: "Подзвонив" },
};

export type TemplateLang = "uk" | "pl";
export const TEMPLATE_LANGS: TemplateLang[] = ["uk", "pl"];
export type ContactTemplate = { id: string; name: string; text: string; channels: ("telegram" | "whatsapp")[]; lang?: TemplateLang };
export type ContactTemplates = { items: ContactTemplate[]; v?: number };

// v2 (night queue 26.12): the sales templates in Ukrainian and Polish. Polite, no pressure, no invented discounts.
// {ім'я} — the client's first name, {посилання на КП} — the published КП of the lead.
export const TEMPLATES_VERSION = 2;
const both: ("telegram" | "whatsapp")[] = ["telegram", "whatsapp"];
export const DEFAULT_CONTACT_TEMPLATES: ContactTemplates = {
  v: TEMPLATES_VERSION,
  items: [
    { id: "hello", name: "Перше повідомлення", lang: "uk", channels: both, text: "Вітаю, {ім'я}! Це Артур з AlphaDigital — ви залишали заявку на сайт. Зручно зараз коротко обговорити задачу?" },
    { id: "missed", name: "Не додзвонився", lang: "uk", channels: both, text: "{ім'я}, добрий день! Не зміг до вас додзвонитися щодо сайту. Напишіть, коли зручно поговорити, або дайте відповідь тут." },
    { id: "meeting", name: "Нагадування про зустріч", lang: "uk", channels: both, text: "{ім'я}, добрий день! Нагадую про нашу сьогоднішню зустріч щодо сайту. Якщо час уже не підходить — напишіть, підберемо інший." },
    { id: "kp_send", name: "Надсилаю КП", lang: "uk", channels: both, text: "{ім'я}, як і домовлялися, надсилаю комерційну пропозицію: {посилання на КП}\nТам структура сайту, терміни й вартість. Якщо з'являться питання або захочете щось змінити — пишіть, обговоримо." },
    { id: "kp_check", name: "Чи переглянули КП?", lang: "uk", channels: both, text: "{ім'я}, добрий день! Чи вдалося переглянути пропозицію? {посилання на КП}\nЯкщо щось незрозуміло або потрібен інший варіант — підкажіть, я підлаштую." },
    { id: "pay50", name: "Нагадування про оплату 50 €", lang: "uk", channels: both, text: "{ім'я}, добрий день! Нагадую про передоплату 50 € для старту роботи над сайтом — вона зараховується у вартість. Якщо потрібно, надішлю реквізити ще раз. Дякую!" },
    { id: "hello_pl", name: "Pierwsza wiadomość", lang: "pl", channels: both, text: "Dzień dobry, {ім'я}! Tu Artur z AlphaDigital — dziękuję za zapytanie o stronę. Kiedy byłoby wygodnie krótko porozmawiać o zadaniu?" },
    { id: "meeting_pl", name: "Przypomnienie o spotkaniu", lang: "pl", channels: both, text: "{ім'я}, dzień dobry! Przypominam o naszym dzisiejszym spotkaniu w sprawie strony. Jeśli termin już nie pasuje, proszę dać znać — znajdziemy inny." },
    { id: "kp_send_pl", name: "Przesyłam ofertę", lang: "pl", channels: both, text: "{ім'я}, zgodnie z ustaleniami przesyłam ofertę: {посилання на КП}\nW ofercie jest struktura strony, terminy i cena. Jeśli pojawią się pytania albo coś warto zmienić — proszę pisać, omówimy." },
    { id: "kp_check_pl", name: "Czy oferta była przejrzana?", lang: "pl", channels: both, text: "{ім'я}, dzień dobry! Czy udało się zapoznać z ofertą? {посилання на КП}\nJeśli coś jest niejasne albo potrzebny jest inny wariant — proszę dać znać, dopasuję." },
    { id: "pay50_pl", name: "Przypomnienie o płatności 50 €", lang: "pl", channels: both, text: "{ім'я}, dzień dobry! Przypominam o przedpłacie 50 € na start prac nad stroną — jest wliczana w cenę. W razie potrzeby wyślę ponownie dane do przelewu. Dziękuję!" },
  ],
};

const MAX_TEMPLATES = 30, MAX_TEXT = 1500;

export function normalizeContactTemplates(raw: unknown): ContactTemplates {
  const src0 = raw && typeof raw === "object" && Array.isArray((raw as ContactTemplates).items) ? (raw as ContactTemplates).items : null;
  if (!src0) return structuredClone(DEFAULT_CONTACT_TEMPLATES);
  // a list saved before v2 gets the new standard templates appended once (the owner's own ones stay as they are)
  const ver = Number((raw as ContactTemplates).v) || 1;
  const have = new Set(src0.map((t) => String((t as ContactTemplate)?.id ?? "")));
  const src = ver < TEMPLATES_VERSION ? [...src0, ...DEFAULT_CONTACT_TEMPLATES.items.filter((t) => !have.has(t.id))] : src0;
  const items: ContactTemplate[] = [];
  const seen = new Set<string>();
  for (const t of src.slice(0, MAX_TEMPLATES)) {
    if (!t || typeof t !== "object") continue;
    const id = String(t.id ?? "").replace(/[^\w-]/g, "").slice(0, 40);
    const text = String(t.text ?? "").slice(0, MAX_TEXT);
    if (!id || seen.has(id) || !text.trim()) continue;
    seen.add(id);
    const ch = Array.isArray(t.channels) ? t.channels.filter((c): c is "telegram" | "whatsapp" => c === "telegram" || c === "whatsapp") : [];
    items.push({ id, name: String(t.name ?? "").trim().slice(0, 80) || "Шаблон", text, channels: ch.length ? [...new Set(ch)] : ["telegram", "whatsapp"], lang: t.lang === "pl" ? "pl" : "uk" });
  }
  return { v: TEMPLATES_VERSION, items };
}

/** the first word of the contact name («Олена Петренко» → «Олена»); a placeholder name («Угода #12», digits) → "" */
export function firstName(name: string | null | undefined): string {
  const w = (name ?? "").trim().split(/\s+/)[0] ?? "";
  if (!w || /^(угода|лід|lead)$/i.test(w) || /^[#\d+]/.test(w)) return "";
  return w;
}

/** {посилання на КП} / {kp} → the КП link; no published КП → the placeholder stays visible, so the owner sees it before sending */
const KP_RE = /\{\s*(посилання\s+на\s+КП|kp)\s*\}/gi;
export const hasKpLink = (text: string) => new RegExp(KP_RE.source, "i").test(text);

/** {ім'я} / {імя} / {name} → the first name; with no name the comma / space around the placeholder is tidied up */
export function fillTemplate(text0: string, lead: { name?: string | null; kpUrl?: string | null }): string {
  const text = lead.kpUrl ? text0.replace(KP_RE, lead.kpUrl) : text0;
  const n = firstName(lead.name);
  const re = /\{\s*(ім['ʼ’]?я|name)\s*\}/gi;
  if (n) return text.replace(re, n);
  return text.replace(/,?\s*\{\s*(ім['ʼ’]?я|name)\s*\}\s*([,!]?)/gi, (_m, _w, p) => p || "").replace(/^\s*[,!]\s*/, "").replace(/ {2,}/g, " ").trim();
}

export const phoneDigits = (phone: string | null | undefined) => (phone ?? "").replace(/\D/g, "");
/** a Telegram username without @ / t.me/ — or "" */
export function tgUsername(v: string | null | undefined): string {
  const s = (v ?? "").trim().replace(/^https?:\/\/(www\.)?t\.me\//i, "").replace(/^@/, "").split(/[/?#\s]/)[0] ?? "";
  return /^[A-Za-z][\w]{3,31}$/.test(s) ? s : "";
}

/** the link a button opens, or null when the lead has nothing for that channel (the button is then hidden) */
export function contactHref(channel: ContactChannel, lead: { phone?: string | null; telegram?: string | null }, text = ""): string | null {
  const d = phoneDigits(lead.phone);
  const q = text.trim() ? encodeURIComponent(text.trim()) : "";
  switch (channel) {
    case "telegram": {
      const u = tgUsername(lead.telegram);
      // t.me has no documented text parameter for a private chat; ?text= works in the desktop / mobile apps for usernames
      if (u) return `https://t.me/${u}${q ? `?text=${q}` : ""}`;
      return d ? `https://t.me/+${d}` : null;
    }
    case "whatsapp": return d ? `https://wa.me/${d}${q ? `?text=${q}` : ""}` : null;
    case "viber": return d ? `viber://chat?number=%2B${d}` : null;
    case "call": return d ? `tel:+${d}` : null;
  }
}

/** templates offered for a channel; the client's language (uk / pl) first */
export const templatesFor = (t: ContactTemplates, ch: "telegram" | "whatsapp", lang?: string | null) =>
  t.items.filter((x) => x.channels.includes(ch)).sort((a, b) => (lang ? Number((b.lang ?? "uk") === lang) - Number((a.lang ?? "uk") === lang) : 0));
