// КП-презентація (commercial proposal) — pure part: settings, the required-data check, the slide model and the STATIC page.
// The page lives on the site (alphadigitalua.com/kp/<slug>) and must never contain or call the CRM: no CRM address, no lead id,
// no CRM field names. Facts come only from the lead's confirmed fields (AI analysis «Застосувати»), the lead itself and site data.
import SITE from "@/lib/kpSiteData.json";
import type { Analysis, KpDraft } from "@/lib/callAnalysis";
import { normalizePresets, type PresetOverrides } from "@/lib/kpPresets";

export type KpSettings = {
  stageId: string;           // the stage that publishes the КП (default «Комерційна пропозиція» = PROPOSAL)
  ttlDays: number;           // link lifetime, days
  siteUrl: string;           // public base of the site
  telegram: string;          // AlphaDigital contacts on slide 10 (empty → hidden)
  whatsapp: string;
  phone: string;
  template: KpTemplate;      // «Шаблон КП» for every lead: slides off by default, hosting price (empty → no slide), reviews for КП
};
export type KpTemplate = { off: string[]; hostingPrice: string; hostingItems: string[]; reviews: string[]; presets: PresetOverrides };
export const DEFAULT_TEMPLATE: KpTemplate = { off: [], hostingPrice: "", hostingItems: [], reviews: [], presets: {} };
export const KP_SETTING_KEY = "kp";
export const DEFAULT_KP: KpSettings = {
  stageId: "PROPOSAL", ttlDays: 30, siteUrl: "https://www.alphadigitalua.com",
  telegram: "", whatsapp: "", phone: SITE.phone, template: DEFAULT_TEMPLATE,
};
const TEMPLATE_SLIDES = ["idea", "structure", "blocks", "pages", "feature", "cases", "leads", "why", "timeline", "price", "payment", "hosting", "later", "start"];
export function normalizeTemplate(raw: unknown): KpTemplate {
  const r = raw && typeof raw === "object" ? (raw as Partial<KpTemplate>) : {};
  const strs = (v: unknown, n: number, len: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, len)).filter(Boolean).slice(0, n) : []);
  const hp = typeof r.hostingPrice === "string" || typeof r.hostingPrice === "number" ? String(r.hostingPrice).replace(",", ".").trim() : "";
  return {
    off: strs(r.off, 20, 20).filter((x) => TEMPLATE_SLIDES.includes(x)),
    hostingPrice: /^\d{1,4}(\.\d{1,2})?$/.test(hp) && Number(hp) > 0 ? hp : "",
    hostingItems: strs(r.hostingItems, 8, 160),
    reviews: strs(r.reviews, 10, 200),
    presets: normalizePresets((r as { presets?: unknown }).presets),
  };
}
export function normalizeKp(raw: unknown): KpSettings {
  const r = raw && typeof raw === "object" ? (raw as Partial<KpSettings>) : {};
  const ttl = Math.round(Number(r.ttlDays));
  const clean = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  return {
    stageId: clean(r.stageId, 60) || DEFAULT_KP.stageId,
    ttlDays: Number.isFinite(ttl) && ttl >= 1 && ttl <= 365 ? ttl : DEFAULT_KP.ttlDays,
    siteUrl: /^https:\/\/[\w.-]+$/.test(clean(r.siteUrl)) ? clean(r.siteUrl) : DEFAULT_KP.siteUrl,
    telegram: /^[A-Za-z][\w]{3,31}$/.test(clean(r.telegram).replace(/^@/, "")) ? clean(r.telegram).replace(/^@/, "") : "",
    whatsapp: clean(r.whatsapp).replace(/\D/g, "").slice(0, 15),
    phone: clean(r.phone, 30) || DEFAULT_KP.phone,
    template: normalizeTemplate((r as { template?: unknown }).template),
  };
}

import { KP_LANGS, type KpLang } from "@/lib/kpLabels";
export { KP_LANGS, KP_LANG_LABEL, type KpLang } from "@/lib/kpLabels";
export const KP_LANG_FIELD = "kp_lang"; // customFields key of the lead («Мова КП»)
const isKpLang = (v: unknown): v is KpLang => typeof v === "string" && (KP_LANGS as string[]).includes(v);
/** the language of the site page the request came from: /pl/…, /en/…, /ru/… → that; the root (Ukrainian) or unknown → null */
export function siteLangOf(url: unknown): KpLang | null {
  if (typeof url !== "string" || !url.trim()) return null;
  let path = url.trim();
  try { path = new URL(path, "https://x.invalid").pathname; } catch { return null; }
  const m = /^\/(pl|en|ru|uk)(?:\/|$)/i.exec(path);
  return m ? (m[1].toLowerCase() as KpLang) : "uk";
}
/** «Мова КП» of a lead: the owner's choice → the language of the site page of the request → Ukrainian */
export function kpLangOf(customFields: unknown): { lang: KpLang; auto: boolean } {
  const cf = customFields && typeof customFields === "object" ? (customFields as Record<string, unknown>) : {};
  if (isKpLang(cf[KP_LANG_FIELD])) return { lang: cf[KP_LANG_FIELD] as KpLang, auto: false };
  return { lang: siteLangOf(cf.page_url) ?? siteLangOf(cf.landing_page) ?? "uk", auto: true };
}
export function parseKpLang(v: unknown): KpLang | null { return isKpLang(v) ? v : null; }
export type KpLead = {
  name: string; projectName?: string | null; amount?: number | null; currency?: string | null; service?: string | null;
  projectDeadline?: string | null; languages?: string | null; siteStructure?: string | null; niche?: string | null;
};
export type KpFacts = Partial<Pick<Analysis, "summary" | "needs" | "niche" | "siteType" | "pages" | "languages" | "deadline" | "nextStep" | "budget"> & { kpDraft: KpDraft }>;
export type KpInput = { slug: string; lead: KpLead; facts: KpFacts; lang: KpLang; date: Date; settings: KpSettings };

// ── required data ──
export function kpTitle(l: KpLead) { return (l.projectName?.trim() || l.name?.trim() || "").replace(/^Угода #\d+$/, ""); }
export function kpSiteType(i: Pick<KpInput, "lead" | "facts">) { return String(i.facts.siteType ?? i.lead.service ?? "").trim(); }
export function kpDeadline(i: Pick<KpInput, "lead" | "facts">) { return String(i.facts.deadline ?? i.facts.kpDraft?.timeline ?? i.lead.projectDeadline ?? "").trim(); }
const isCard = (t: string) => /візитк|визитк|business card|wizytówk/i.test(t);
const LOCALE: Record<KpLang, string> = { uk: "uk-UA", ru: "ru-RU", pl: "pl-PL", en: "en-GB" };
const FROM: Record<KpLang, string> = { uk: "від", ru: "от", pl: "od", en: "from" };
/** the price shown: the lead's amount → the confirmed «від …» of the КП draft → the site's public «від 200 €» for a business card */
export function kpPrice(i: Pick<KpInput, "lead" | "facts"> & { lang?: KpLang }): string {
  const a = Number(i.lead.amount);
  const lang: KpLang = isKpLang(i.lang) ? i.lang : "uk";
  if (Number.isFinite(a) && a > 0) return `${new Intl.NumberFormat(LOCALE[lang]).format(a)} ${i.lead.currency === "UAH" ? (lang === "uk" || lang === "ru" ? "грн" : "UAH") : i.lead.currency === "USD" ? "$" : "€"}`;
  if (i.facts.kpDraft?.price?.trim()) return i.facts.kpDraft.price.trim();
  if (isCard(kpSiteType(i))) return `${FROM[lang]} ${SITE.prices[0].from} €`;
  return "";
}
/** what is missing for a КП (empty → may publish). The labels go into «КП не створено: бракує …». */
export function kpMissing(i: Pick<KpInput, "lead" | "facts">, confirmedCount: number): string[] {
  const m: string[] = [];
  if (!kpTitle(i.lead)) m.push("назва / ім'я клієнта");
  if (!kpSiteType(i)) m.push("тип сайту");
  if (!kpPrice(i)) m.push("ціна (сума в ліді або «від …»)");
  // термін більше не потрібен окремо: він береться з типу сайту, як на сайті (kpPresets.siteTerm)
  if (confirmedCount < 1) m.push("хоча б одне підтверджене поле з AI-розбору розмови");
  return m;
}

// ── «частина даних не цією мовою» ──
// Facts from the conversation are never translated automatically: the owner sees which of them do not look like the КП language.
const CYR = /[\u0400-\u04FF]/, UK_ONLY = /[іїєґ]/i, RU_ONLY = /[ыэъё]/i, LAT_WORD = /\b[A-Za-zÀ-ž]{3,}\b/g, CYR_WORD = /[\u0400-\u04FF]{3,}/g;
function looksForeign(text: string, lang: KpLang): boolean {
  const t = text.trim();
  if (!t) return false;
  if (lang === "pl" || lang === "en") return CYR.test(t);
  if (lang === "uk" && RU_ONLY.test(t)) return true;
  if (lang === "ru" && UK_ONLY.test(t)) return true;
  // uk / ru: a text written mostly in Latin words (brand names alone are fine)
  const lat = (t.match(LAT_WORD) ?? []).length, cyr = (t.match(CYR_WORD) ?? []).length;
  return lat >= 3 && lat > cyr;
}
/** the facts of the КП that are not in its language (labels for the warning); the client's name / company is never checked */
export function kpForeignFields(i: Pick<KpInput, "lead" | "facts" | "lang">): string[] {
  const f = i.facts, d = f.kpDraft;
  const parts: [string, unknown[]][] = [
    ["тип сайту", [kpSiteType(i)]], ["задача", [f.summary, d?.problem]], ["цілі", f.needs ?? []], ["рішення", [d?.solution]],
    ["сторінки й блоки", (f.pages ?? []).flatMap((p) => [p.name, ...p.blocks])], ["терміни", [kpDeadline(i)]], ["ціна", [d?.price]],
  ];
  return parts.filter(([, vals]) => vals.some((v) => typeof v === "string" && looksForeign(v, i.lang))).map(([k]) => k);
}

/** KP stats for the card from the tracked events */
export type KpEventRow = { kind: string; slide: number | null; key: string | null; sec: number | null; target: string | null; sid: string | null; at: Date };
export function kpStats(ev: KpEventRow[], slideKeys: string[]) {
  const opens = ev.filter((e) => e.kind === "open");
  const lastOpen = opens.reduce<Date | null>((m, e) => (!m || e.at > m ? e.at : m), null);
  const maxSlide = ev.reduce((m, e) => Math.max(m, e.slide ?? 0), 0);
  const priceIdx = slideKeys.indexOf("price") + 1;
  const priceSec = ev.filter((e) => e.kind === "slide" && (e.key === "price" || (priceIdx > 0 && !e.key && e.slide === priceIdx))).reduce((s, e) => s + (e.sec ?? 0), 0);
  const clicks: Record<string, number> = {};
  for (const e of ev) if (e.kind === "click" && e.target) clicks[e.target] = (clicks[e.target] ?? 0) + 1;
  return { opens: opens.length, lastOpen, maxSlide, total: slideKeys.length, priceSec, clicks };
}
export { CLICK_LABEL } from "@/lib/kpLabels";
