// whisper.cpp initial prompt: the studio's vocabulary + the client's first name and niche from the lead (handed over by the CRM
// with the upload). It only biases the spelling of known words ("лендинг", "Google Ads", the client's name) — it is never added to
// the transcript. Kept short: whisper uses at most ~220 tokens of the prompt.
export const VOCAB_UK = "AlphaDigital, лендинг, сайт-візитка, багатомовний, інтернет-магазин, Telegram, Instagram, WhatsApp, Viber, телефон, CRM, SEO, Google Ads, домен, хостинг, КП";
export const VOCAB_INTL = "AlphaDigital, Telegram, Instagram, WhatsApp, Viber, CRM, SEO, Google Ads";

const clean = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f"«»<>{}\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** hint = { name?, niche? } from the lead; lang = the detected language of the recording */
export function buildPrompt(hint = {}, lang = "uk") {
  const name = clean(hint.name, 40).split(" ")[0] ?? "";
  const niche = clean(hint.niche, 60);
  const ua = lang === "uk" || lang === "ru";
  const parts = [`${ua ? "Розмова про сайт" : lang === "pl" ? "Rozmowa o stronie" : "A call about a website"}: ${ua ? VOCAB_UK : VOCAB_INTL}.`];
  if (name) parts.push(`${ua ? "Клієнт" : lang === "pl" ? "Klient" : "Client"}: ${name}.`);
  if (niche) parts.push(`${ua ? "Ніша" : lang === "pl" ? "Branża" : "Niche"}: ${niche}.`);
  return parts.join(" ");
}

/** the x-hint header (base64url JSON from the CRM) → { name, niche } | null; garbage → null */
export function parseHint(header) {
  if (!header || typeof header !== "string" || header.length > 600) return null;
  try {
    const j = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
    if (!j || typeof j !== "object") return null;
    const h = { name: clean(j.name, 40), niche: clean(j.niche, 60) };
    return h.name || h.niche ? h : null;
  } catch { return null; }
}
