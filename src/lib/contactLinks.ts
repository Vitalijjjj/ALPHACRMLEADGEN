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

export type ContactTemplate = { id: string; name: string; text: string; channels: ("telegram" | "whatsapp")[] };
export type ContactTemplates = { items: ContactTemplate[] };

export const DEFAULT_CONTACT_TEMPLATES: ContactTemplates = {
  items: [
    { id: "hello", name: "Перше повідомлення", channels: ["telegram", "whatsapp"], text: "Вітаю, {ім'я}! Це Артур з AlphaDigital — ви залишали заявку на сайт. Зручно зараз коротко обговорити задачу?" },
    { id: "missed", name: "Не додзвонився", channels: ["telegram", "whatsapp"], text: "{ім'я}, добрий день! Не зміг до вас додзвонитися щодо сайту. Напишіть, коли зручно поговорити, або дайте відповідь тут." },
  ],
};

const MAX_TEMPLATES = 30, MAX_TEXT = 1500;

export function normalizeContactTemplates(raw: unknown): ContactTemplates {
  const src = raw && typeof raw === "object" && Array.isArray((raw as ContactTemplates).items) ? (raw as ContactTemplates).items : null;
  if (!src) return structuredClone(DEFAULT_CONTACT_TEMPLATES);
  const items: ContactTemplate[] = [];
  const seen = new Set<string>();
  for (const t of src.slice(0, MAX_TEMPLATES)) {
    if (!t || typeof t !== "object") continue;
    const id = String(t.id ?? "").replace(/[^\w-]/g, "").slice(0, 40);
    const text = String(t.text ?? "").slice(0, MAX_TEXT);
    if (!id || seen.has(id) || !text.trim()) continue;
    seen.add(id);
    const ch = Array.isArray(t.channels) ? t.channels.filter((c): c is "telegram" | "whatsapp" => c === "telegram" || c === "whatsapp") : [];
    items.push({ id, name: String(t.name ?? "").trim().slice(0, 80) || "Шаблон", text, channels: ch.length ? [...new Set(ch)] : ["telegram", "whatsapp"] });
  }
  return { items };
}

/** the first word of the contact name («Олена Петренко» → «Олена»); a placeholder name («Угода #12», digits) → "" */
export function firstName(name: string | null | undefined): string {
  const w = (name ?? "").trim().split(/\s+/)[0] ?? "";
  if (!w || /^(угода|лід|lead)$/i.test(w) || /^[#\d+]/.test(w)) return "";
  return w;
}

/** {ім'я} / {імя} / {name} → the first name; with no name the comma / space around the placeholder is tidied up */
export function fillTemplate(text: string, lead: { name?: string | null }): string {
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

/** templates offered for a channel */
export const templatesFor = (t: ContactTemplates, ch: "telegram" | "whatsapp") => t.items.filter((x) => x.channels.includes(ch));
