// «Що горить»: the daily ad alerts. Pure rules — no DB, no network: plain rows in, a list of items out.
// Server part (data collection, thresholds, Telegram): src/lib/adAlertsServer.ts. Same items feed the block on «Реклама» and the Telegram message.
// Privacy: nothing here ever sees a lead's name / phone / e-mail — leads are numbers (#101) and counts only.
import { addDays } from "@/lib/seo";
import { kyivToday } from "@/lib/site";
import { nameKey } from "@/lib/adsFeed";
import { TOUCH_KEY } from "@/lib/touches";

export const ALERT_RULES = [
  { id: "g_camp", n: 1, label: "Google: кампанія за 3 дні без цільових лідів" },
  { id: "g_track", n: 2, label: "Google: учора витрати й 0 конверсій (відстеження)" },
  { id: "g_key", n: 3, label: "Google: ключ за 7 днів без конверсій (топ)" },
  { id: "g_term", n: 4, label: "Google: пошуковий запит за 30 днів без конверсій, не в мінусах (топ)" },
  { id: "g_page", n: 5, label: "Google: сторінка з оголошення не віддає 200" },
  { id: "g_ad", n: 5, label: "Google: активне оголошення відхилене" },
  { id: "g_change", n: 6, label: "Google: зміни в кабінеті не вручну (+ скільки змін учора)" },
  { id: "fb_camp", n: 7, label: "Meta: кампанія за 3 дні без лідів" },
  { id: "fb_cpl", n: 7, label: "Meta: ціна цільового за 7 днів вища за поріг" },
  { id: "fb_gap", n: 8, label: "Ліди: є в FB-аркуші, немає в CRM" },
  { id: "fb_hook", n: 8, label: "Ліди: Meta-лід створено з аркуша — веб-хук не доставив ім'я й відповіді форми" },
  { id: "unproc", n: 9, label: "Ліди: «Новий» / «Кваліфікація» понад добу без контакту" },
  { id: "stale", n: 10, label: "Дані: аркуш не оновлювався" },
] as const;
export type RuleId = (typeof ALERT_RULES)[number]["id"];

export interface Thresholds {
  gCampSpend3d: number;     // ₴ — rule 1
  gDaySpend: number;        // ₴ — rule 2
  gKeySpend7d: number;      // ₴ — rule 3
  gTermSpend30d: number;    // ₴ — rule 4
  fbCampSpend3dUsd: number; // $ — rule 7, «0 лідів»
  fbCostPerTargetUsd: number; // $ — rule 7, ціна цільового за 7 днів
  fbGapHours: number;       // rule 8
  unprocHours: number;      // rule 9
  unprocMaxDays: number;    // rule 9: older leads are history, not news
  staleDays: number;        // rule 10
  topN: number;             // rules 3, 4
  manualTools: string[];    // rule 6: the tools of the «GA зміни» sheet that mean «a person did it»
}
export const DEFAULT_THRESHOLDS: Thresholds = {
  gCampSpend3d: 1500, gDaySpend: 500, gKeySpend7d: 800, gTermSpend30d: 300,
  fbCampSpend3dUsd: 20, fbCostPerTargetUsd: 12, fbGapHours: 2, unprocHours: 24, unprocMaxDays: 14, staleDays: 2, topN: 5,
  manualTools: ["GOOGLE_ADS_WEB_CLIENT", "GOOGLE_ADS_EDITOR"],
};
export interface AlertSettings { thresholds: Thresholds; off: RuleId[] }
export const ALERT_SETTINGS_KEY = "adAlerts";

export function normalizeAlertSettings(raw: unknown): AlertSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as { thresholds?: Record<string, unknown>; off?: unknown };
  const t = r.thresholds ?? {};
  const out = { ...DEFAULT_THRESHOLDS } as Record<string, unknown>;
  for (const k of Object.keys(DEFAULT_THRESHOLDS) as (keyof Thresholds)[]) {
    if (k === "manualTools") {
      const list = Array.isArray(t.manualTools) ? t.manualTools.map((x) => String(x).trim().toUpperCase()).filter(Boolean) : null;
      if (list?.length) out.manualTools = [...new Set(list)];
      continue;
    }
    const v = Number(t[k]);
    if (t[k] !== null && t[k] !== "" && Number.isFinite(v) && v >= 0) out[k] = v;
  }
  out.topN = Math.min(20, Math.max(1, Math.round(out.topN as number)));
  const ids = new Set<string>(ALERT_RULES.map((x) => x.id));
  return { thresholds: out as unknown as Thresholds, off: Array.isArray(r.off) ? [...new Set(r.off.filter((x): x is RuleId => typeof x === "string" && ids.has(x)))] : [] };
}

export type Tone = "red" | "amber" | "clean" | "stale" | "info";
export const TONE_EMOJI: Record<Tone, string> = { red: "🔴", amber: "🟠", clean: "🧹", stale: "📭", info: "ℹ️" };
const TONE_ORDER: Tone[] = ["red", "amber", "clean", "stale", "info"];

export interface AlertLine { text: string; href?: string }
export interface AlertItem { id: string; rule: RuleId; n: number; tone: Tone; title: string; lines: AlertLine[]; href?: string }

// ── input ──

export interface GDay { date: string; campaignId: string; campaign: string; adgroup: string; keywordId: string; keyword: string; matchType: string; spendUah: number; conversions: number }
export interface GTerm { campaign: string; searchTerm: string; status: string; clicks: number; spend: number; conversions: number }
export interface GNegative { keyword: string; matchType: string; where: string }
export interface GChange { at: Date; tool: string; object: string; operation: string; campaign: string }
export interface GPage { url: string; code: string; redirectTo: string }
export interface GAd { campaign: string; adgroup: string; adId: string; status: string; approval: string }
/** a Google lead of the last days: its campaign (name key, null — not known), state */
export interface GLead { number: number; campaign: string | null; targeted: boolean; active: boolean }
export interface FbDay { date: string; campaignId: string; campaign: string; spendUsd: number; fbLeads: number }
export interface FbLeadRow { number: number; day: string; campaignId: string | null; targeted: boolean; active: boolean }
export interface Fresh { name: string; ageDays: number | null; error?: string; note?: string }

export interface AlertData {
  now: Date;
  google: null | {
    daily: GDay[];                  // last 7+ days
    terms: GTerm[]; termRate: number; negatives: GNegative[];
    changes: GChange[]; pages: GPage[]; ads: GAd[];
    leads: GLead[];                 // created in the last 3 days (Kyiv) + today
  };
  fb: null | {
    daily: FbDay[];                 // last 7+ days
    leads: FbLeadRow[];             // created in the last 7 days
    orphans: { at: Date }[];        // rows of «FB ліди → CRM» that did not become CRM leads
    sheetOnly?: { number: number; createdAt: Date }[]; // Meta leads the sheet created and the webhook never completed (last 14 days)
  };
  unprocessed: { number: number; createdAt: Date }[]; // already filtered: stage, age, no contact
  fresh: Fresh[];
  campaignHref: { google: string; fb: string };
  leadHref: (n: number) => string;
}

// ── helpers ──

const nb = (s: string) => s.replace(/[  ]/g, " ");
export const uah = (v: number) => nb(`${Math.round(v).toLocaleString("uk-UA")} ₴`);
export const usd = (v: number) => `$${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10}`;
const plural = (v: number, one: string, few: string, many: string) => {
  const a = Math.abs(v) % 100, b = a % 10;
  return `${v} ${a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many}`;
};
const days = (v: number) => plural(v, "день", "дні", "днів");
const shortDay = (k: string) => `${k.slice(8, 10)}.${k.slice(5, 7)}`;
const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
const group = <T,>(xs: T[], key: (x: T) => string) => {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
};
const inDays = (d: string, from: string, to: string) => d >= from && d <= to;
const item = (rule: RuleId, tone: Tone, title: string, lines: AlertLine[], extra: { href?: string; key?: string } = {}): AlertItem => ({
  id: extra.key ? `${rule}:${extra.key}` : rule, rule, n: ALERT_RULES.find((r) => r.id === rule)!.n, tone, title, lines, href: extra.href,
});
const clip = (s: string, n = 70) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const hoursText = (h: number) => (h >= 48 ? `${Math.round(h / 24)} дн` : `${Math.round(h)} год`);

export const TOOL_LABEL: Record<string, string> = {
  GOOGLE_ADS_WEB_CLIENT: "кабінет (вручну)", GOOGLE_ADS_EDITOR: "Google Ads Editor", GOOGLE_ADS_RECOMMENDATIONS: "рекомендації Google",
  GOOGLE_ADS_AUTOMATED_RULE: "автоправило", GOOGLE_ADS_SCRIPTS: "скрипт", GOOGLE_ADS_API: "API / сторонній інструмент", UNKNOWN: "невідомо",
};
export const toolLabel = (t: string) => TOOL_LABEL[t.toUpperCase()] ?? t;

// ── the rules ──

type Ctx = { data: AlertData; t: Thresholds; today: string; d3: [string, string]; d7: [string, string]; yday: string };

/** 1 · Google: a campaign spent ≥ X for 3 days and no targeted lead came */
function gCamp({ data, t, d3 }: Ctx): AlertItem | null {
  const g = data.google; if (!g) return null;
  const rows = g.daily.filter((r) => inDays(r.date, ...d3));
  const unattributed = g.leads.filter((l) => !l.campaign).length;
  const lines: AlertLine[] = []; let red = false;
  for (const [, list] of [...group(rows, (r) => r.campaignId || nameKey(r.campaign))].sort((a, b) => sum(b[1], (r) => r.spendUah) - sum(a[1], (r) => r.spendUah))) {
    const spend = sum(list, (r) => r.spendUah);
    if (spend < t.gCampSpend3d) continue;
    const name = list[0].campaign || list[0].campaignId;
    const mine = g.leads.filter((l) => l.campaign === nameKey(name));
    if (mine.some((l) => l.targeted)) continue;
    const inWork = mine.filter((l) => l.active).length;
    if (!inWork) red = true;
    const note = mine.length ? ` · лідів ${mine.length}${inWork ? `, ще в роботі ${inWork}` : ""}` : " · лідів немає";
    lines.push({ text: `«${clip(name)}» — ${uah(spend)} за 3 дні, цільових 0${note}`, href: data.campaignHref.google });
  }
  if (!lines.length) return null;
  if (unattributed) { red = false; lines.push({ text: `+ ${plural(unattributed, "лід Google", "ліди Google", "лідів Google")} без прив'язки до кампанії — можливо, цільові серед них` }); }
  return item("g_camp", red ? "red" : "amber", "Google: кампанії з витратами й без цільових лідів", lines, { href: data.campaignHref.google });
}

/** 2 · Google: yesterday > X ₴ and 0 conversions — the tracking may be down */
function gTrack({ data, t, yday }: Ctx): AlertItem | null {
  const g = data.google; if (!g) return null;
  const rows = g.daily.filter((r) => r.date === yday);
  if (!rows.length) return null;
  const spend = sum(rows, (r) => r.spendUah);
  if (spend <= t.gDaySpend || sum(rows, (r) => r.conversions) > 0) return null;
  return item("g_track", "red", `Google: учора ${uah(spend)} і жодної конверсії — можливо, злетіло відстеження`,
    [{ text: "Перевір тег / ціль «заявка» у Google Ads і GA4" }], { href: data.campaignHref.google });
}

/** 3 · Google: a keyword spent ≥ X in 7 days and brought no conversion — top N */
function gKey({ data, t, d7 }: Ctx): AlertItem | null {
  const g = data.google; if (!g) return null;
  const rows = g.daily.filter((r) => inDays(r.date, ...d7) && r.keyword);
  const bad = [...group(rows, (r) => `${r.campaignId}|${r.keywordId || r.keyword}`).values()]
    .map((l) => ({ l, spend: sum(l, (r) => r.spendUah), conv: sum(l, (r) => r.conversions) }))
    .filter((x) => x.spend >= t.gKeySpend7d && x.conv <= 0)
    .sort((a, b) => b.spend - a.spend);
  if (!bad.length) return null;
  const top = bad.slice(0, t.topN);
  return item("g_key", "amber", `Google: ${plural(bad.length, "ключ", "ключі", "ключів")} без конверсій за 7 днів${bad.length > top.length ? ` (топ-${top.length})` : ""}`,
    top.map((x) => ({ text: `«${clip(x.l[0].keyword)}» [${x.l[0].matchType.toLowerCase() || "—"}] · ${clip(x.l[0].campaign, 40)} — ${uah(x.spend)}`, href: data.campaignHref.google })),
    { href: data.campaignHref.google });
}

/** is a search term already covered by the account's negatives? */
export function isNegated(term: string, status: string, campaign: string, negatives: GNegative[], campaigns: Set<string>): boolean {
  if (/^(EXCLUDED|ADDED_EXCLUDED)$/i.test(status.trim())) return true;
  const words = nameKey(term).split(" ").filter(Boolean);
  return negatives.some((n) => {
    const scope = nameKey(n.where);
    if (scope && campaigns.has(scope) && scope !== nameKey(campaign)) return false; // a negative of another campaign
    const k = nameKey(n.keyword.replace(/^[\[\]"+-]+|[\[\]"]+$/g, ""));
    if (!k) return false;
    const type = n.matchType.toUpperCase() || (n.keyword.startsWith("[") ? "EXACT" : n.keyword.startsWith('"') ? "PHRASE" : "BROAD");
    if (type === "EXACT") return k === nameKey(term);
    if (type === "PHRASE") return ` ${nameKey(term)} `.includes(` ${k} `);
    return k.split(" ").every((w) => words.includes(w));
  });
}

/** 4 · Google: a search query spent ≥ X in 30 days, no conversions, not in negatives — top N */
function gTerm({ data, t }: Ctx): AlertItem | null {
  const g = data.google; if (!g) return null;
  const camps = new Set(g.daily.map((r) => nameKey(r.campaign)));
  const bad = g.terms
    .map((x) => ({ x, spend: x.spend * g.termRate }))
    .filter(({ x, spend }) => spend >= t.gTermSpend30d && x.conversions <= 0 && !isNegated(x.searchTerm, x.status, x.campaign, g.negatives, camps))
    .sort((a, b) => b.spend - a.spend);
  if (!bad.length) return null;
  const top = bad.slice(0, t.topN);
  return item("g_term", "clean", `Google: ${plural(bad.length, "запит", "запити", "запитів")} без конверсій за 30 днів, не в мінусах${bad.length > top.length ? ` (топ-${top.length})` : ""}`,
    top.map(({ x, spend }) => ({ text: `«${clip(x.searchTerm)}» · ${clip(x.campaign, 40)} — ${uah(spend)}, ${plural(x.clicks, "клік", "кліки", "кліків")}` })),
    { href: data.campaignHref.google });
}

const path = (u: string) => { try { const p = new URL(u); return `${p.host}${p.pathname === "/" ? "" : p.pathname}`; } catch { return u.replace(/[?#].*$/, ""); } };

/** 5a · Google: a page of an ad does not answer 200 */
function gPage({ data }: Ctx): AlertItem | null {
  const g = data.google; if (!g) return null;
  const bad = g.pages.filter((p) => p.url && p.code.trim() !== "200");
  if (!bad.length) return null;
  return item("g_page", "red", `Google: ${plural(bad.length, "сторінка", "сторінки", "сторінок")} з оголошень не віддає 200`,
    bad.slice(0, 10).map((p) => ({ text: `${clip(path(p.url), 80)} — ${p.code.trim() || "немає відповіді"}${p.redirectTo ? ` → ${clip(path(p.redirectTo), 50)}` : ""}` })), { href: data.campaignHref.google });
}

/** 5b · Google: an active ad is disapproved */
function gAd({ data }: Ctx): AlertItem | null {
  const g = data.google; if (!g) return null;
  const bad = g.ads.filter((a) => /^enabled$/i.test(a.status.trim()) && /disapprov/i.test(a.approval));
  if (!bad.length) return null;
  return item("g_ad", "red", `Google: ${plural(bad.length, "активне оголошення відхилене", "активні оголошення відхилені", "активних оголошень відхилено")}`,
    bad.slice(0, 10).map((a) => ({ text: `${clip(a.campaign, 40)} / ${clip(a.adgroup, 30)} · ${a.adId}` })), { href: data.campaignHref.google });
}

/** 6 · Google: yesterday's changes made not by a person + the info line «скільки змін учора і хто» */
function gChange({ data, t, yday }: Ctx): AlertItem[] {
  const g = data.google; if (!g) return [];
  const all = g.changes.filter((c) => kyivToday(c.at) === yday);
  if (!all.length) return [];
  const manual = new Set(t.manualTools.map((x) => x.toUpperCase()));
  const auto = all.filter((c) => !manual.has(c.tool.toUpperCase()));
  const out: AlertItem[] = [];
  if (auto.length) {
    const lines = [...group(auto, (c) => c.tool.toUpperCase() || "UNKNOWN")].sort((a, b) => b[1].length - a[1].length).map(([tool, list]) => {
      const objs = [...group(list, (c) => `${c.operation.toLowerCase()} ${c.object.toLowerCase()}`)].sort((a, b) => b[1].length - a[1].length).slice(0, 3).map(([k, l]) => `${k} ×${l.length}`).join(", ");
      const camps = [...new Set(list.map((c) => c.campaign).filter(Boolean))].slice(0, 2).map((c) => clip(c, 30)).join(", ");
      return { text: `${toolLabel(tool)} — ${list.length}: ${objs}${camps ? ` · ${camps}` : ""}` };
    });
    out.push(item("g_change", "amber", `Google: ${plural(auto.length, "зміна", "зміни", "змін")} в кабінеті не вручну (учора)`, lines, { key: "auto", href: data.campaignHref.google }));
  }
  const who = [...group(all, (c) => c.tool.toUpperCase() || "UNKNOWN")].sort((a, b) => b[1].length - a[1].length).map(([tool, l]) => `${toolLabel(tool)} ${l.length}`).join(", ");
  out.push(item("g_change", "info", `Google: змін у кабінеті учора — ${all.length} (${who})`, [], { key: "info" }));
  return out;
}

/** campaigns that spent ≥ $X in 3 days and have no leads (FB leads of the sheet nor CRM leads) */
function fbSilent({ data, t, d3 }: Ctx): { id: string; name: string; spend: number }[] {
  const f = data.fb; if (!f) return [];
  const rows = f.daily.filter((r) => inDays(r.date, ...d3));
  const out: { id: string; name: string; spend: number }[] = [];
  for (const [id, list] of group(rows, (r) => r.campaignId)) {
    const spend = sum(list, (r) => r.spendUsd);
    if (spend < t.fbCampSpend3dUsd) continue;
    if (sum(list, (r) => r.fbLeads) > 0 || f.leads.some((l) => l.campaignId === id && l.day >= d3[0])) continue;
    out.push({ id, name: list[0].campaign || id, spend });
  }
  return out.sort((a, b) => b.spend - a.spend);
}

/** 7a · Meta: a campaign spent ≥ $X in 3 days and has no leads */
function fbCamp(c: Ctx): AlertItem | null {
  const list = fbSilent(c);
  return list.length ? item("fb_camp", "red", "Meta: кампанії з витратами й без лідів",
    list.map((x) => ({ text: `«${clip(x.name)}» — ${usd(x.spend)} за 3 дні, 0 лідів`, href: c.data.campaignHref.fb })), { href: c.data.campaignHref.fb }) : null;
}

/** 7b · Meta: cost per TARGETED lead over 7 days is above the threshold (campaigns already in 7a are not repeated) */
function fbCpl(c: Ctx): AlertItem | null {
  const { data, t, d7 } = c;
  const f = data.fb; if (!f) return null;
  const silent = new Set(fbSilent(c).map((x) => x.id));
  const bad: { name: string; spend: number; targeted: number }[] = [];
  for (const [id, list] of group(f.daily.filter((r) => inDays(r.date, ...d7)), (r) => r.campaignId)) {
    const spend = sum(list, (r) => r.spendUsd);
    const targeted = f.leads.filter((l) => l.campaignId === id && l.targeted).length;
    if (spend < t.fbCostPerTargetUsd || silent.has(id)) continue;
    if (targeted > 0 && spend / targeted <= t.fbCostPerTargetUsd) continue;
    bad.push({ name: list[0].campaign || id, spend, targeted });
  }
  if (!bad.length) return null;
  bad.sort((a, b) => b.spend - a.spend);
  return item("fb_cpl", "amber", `Meta: ціна цільового вища за ${usd(t.fbCostPerTargetUsd)} (7 днів)`,
    bad.map((b) => ({ text: `«${clip(b.name)}» — ${usd(b.spend)}, цільових ${b.targeted}${b.targeted ? ` → ${usd(b.spend / b.targeted)} за цільовий` : ""}`, href: data.campaignHref.fb })), { href: data.campaignHref.fb });
}

/** 8 · a Facebook-form lead is in the sheet but is not a CRM lead for more than N hours */
function fbGap({ data, t }: Ctx): AlertItem | null {
  const f = data.fb; if (!f) return null;
  const old = f.orphans.map((o) => (data.now.getTime() - o.at.getTime()) / 3_600_000).filter((h) => h > t.fbGapHours);
  if (!old.length) return null;
  return item("fb_gap", "red", `Ліди з FB-форм, яких немає в CRM понад ${t.fbGapHours} год: ${old.length}`,
    [{ text: `Найстарішому ${hoursText(Math.max(...old))}. Перевір «FB ліди → CRM» і веб-хук: у них немає телефона / пошти або імпорт не створив лід` }]);
}

/** 8 · a Meta lead was created from the «FB ліди → CRM» sheet (no name, no answers) and the webhook has not completed it for N hours */
function fbHook({ data, t }: Ctx): AlertItem | null {
  const list = (data.fb?.sheetOnly ?? []).filter((l) => (data.now.getTime() - l.createdAt.getTime()) / 3_600_000 > t.fbGapHours);
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const shown = sorted.slice(0, 15);
  return item("fb_hook", "red", `Ліди Meta без імені й відповідей форми: ${list.length}`, [
    { text: `Угоди: ${shown.map((l) => `#${l.number}`).join(", ")}${sorted.length > shown.length ? ` … ще ${sorted.length - shown.length}` : ""}` },
    { text: `Лід створив аркуш «FB ліди → CRM», а веб-хук його не доповнив (найстарішому ${hoursText((data.now.getTime() - sorted[0].createdAt.getTime()) / 3_600_000)}). Перевір поллер лідів Meta на Mac (~/.crm-alpha-fb-leads/log.txt) і ключ веб-хука` },
    ...shown.slice(0, 5).map((l) => ({ text: `#${l.number}`, href: data.leadHref(l.number) })),
  ]);
}

/** 9 · leads on «Новий» / «Кваліфікація» for more than a day with no contact (the list is prepared on the server) */
function unproc({ data }: Ctx): AlertItem | null {
  const list = data.unprocessed;
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const shown = sorted.slice(0, 15);
  return item("unproc", "amber", `Ліди без контакту понад добу: ${list.length}`, [
    { text: `Угоди: ${shown.map((l) => `#${l.number}`).join(", ")}${sorted.length > shown.length ? ` … ще ${sorted.length - shown.length}` : ""}` },
    ...shown.slice(0, 5).map((l) => ({ text: `#${l.number} — ${hoursText((data.now.getTime() - l.createdAt.getTime()) / 3_600_000)} без контакту`, href: data.leadHref(l.number) })),
  ]);
}

/** 10 · a sheet was not refreshed for more than N days (the script or the Meta token is down) */
function stale({ data, t }: Ctx): AlertItem | null {
  const bad = data.fresh.filter((f) => f.error || f.ageDays === null || f.ageDays > t.staleDays);
  if (!bad.length) return null;
  return item("stale", "stale", "Дані не оновлюються", bad.map((f) => ({
    text: `${f.name}: ${f.error ? `помилка — ${clip(f.error, 90)}` : f.ageDays === null ? f.note ?? "ще не завантажувався" : `останні дані ${days(f.ageDays)} тому`}`,
  })));
}

/** All items for the current thresholds, the most urgent first. Rules switched off are skipped. */
export function evaluateAlerts(data: AlertData, settings: AlertSettings): AlertItem[] {
  const today = kyivToday(data.now);
  const ctx: Ctx = { data, t: settings.thresholds, today, yday: addDays(today, -1), d3: [addDays(today, -3), addDays(today, -1)], d7: [addDays(today, -7), addDays(today, -1)] };
  const off = new Set<string>(settings.off);
  const run = (id: RuleId, f: (c: Ctx) => AlertItem | AlertItem[] | null): AlertItem[] => (off.has(id) ? [] : [f(ctx) ?? []].flat());
  const items = [
    ...run("g_camp", gCamp), ...run("g_track", gTrack), ...run("g_key", gKey), ...run("g_term", gTerm), ...run("g_page", gPage), ...run("g_ad", gAd),
    ...run("g_change", gChange), ...run("fb_camp", fbCamp), ...run("fb_cpl", fbCpl), ...run("fb_gap", fbGap), ...run("fb_hook", fbHook), ...run("unproc", unproc), ...run("stale", stale),
  ];
  return items.sort((a, b) => TONE_ORDER.indexOf(a.tone) - TONE_ORDER.indexOf(b.tone) || a.n - b.n);
}

/** Telegram goes out only when something needs action: the info line alone never sends a message */
export const needsAttention = (items: AlertItem[]) => items.some((i) => i.tone !== "info");

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const MAX_TEXT = 3800;

/** The Telegram message (HTML): a short list with emoji, no links, no personal data */
export function telegramText(items: AlertItem[], today: string): string {
  const head = `<b>Що горить · ${shortDay(today)}</b>`;
  const blocks = items.map((i) => [`${TONE_EMOJI[i.tone]} ${esc(i.title)}`, ...i.lines.map((l) => `   · ${esc(l.text)}`)].join("\n"));
  let out = head;
  let skipped = 0;
  for (const b of blocks) {
    if ((out + "\n\n" + b).length > MAX_TEXT) { skipped++; continue; }
    out += "\n\n" + b;
  }
  return skipped ? `${out}\n\n… і ще ${skipped} — у CRM → Реклама` : out;
}

// ── rule 9 helpers / sending ──

const GRACE_MS = 60_000; // an activity within a minute of creation is the system's (intake notes, automation), not a manager's
const CONTACT_TYPES = ["CALL", "MESSAGE", "NOTE", "STATUS_CHANGE"];

/** A manager did something with the lead after it was created: a call, a message (WhatsApp / Telegram / Viber), a comment, a stage change, a «touch», a contact date */
export function hasContact(l: { createdAt: Date; lastContact: Date | null; customFields: unknown; activities: { type: string; createdAt: Date }[] }): boolean {
  const after = l.createdAt.getTime() + GRACE_MS;
  if (l.activities.some((a) => CONTACT_TYPES.includes(a.type) && a.createdAt.getTime() > after)) return true;
  if (l.lastContact && l.lastContact.getTime() > after) return true;
  const cf = l.customFields && typeof l.customFields === "object" ? (l.customFields as Record<string, unknown>) : {};
  const t = cf[TOUCH_KEY] as { at?: unknown } | undefined;
  return Array.isArray(t?.at) && t.at.length > 0;
}

export type SendDecision = "manual" | "not_configured" | "already" | "nothing" | "send";
/**
 * Whether the Telegram message goes out. Only the cron asks to send; ALERT_* not set → never; once per Kyiv day;
 * only when something needs action (the «ℹ️ змін учора» line alone is not a reason to write).
 */
export function sendDecision(o: { send: boolean; configured: boolean; sentDay?: string; today: string; items: AlertItem[] }): SendDecision {
  if (!o.send) return "manual";
  if (!o.configured) return "not_configured";
  if (o.sentDay === o.today) return "already";
  return needsAttention(o.items) ? "send" : "nothing";
}
