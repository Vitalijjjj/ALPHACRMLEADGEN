// «Дашборд → Сайт → Поведінка (Clarity)»: pure helpers shared by the server, the page and the fixture check.
// Microsoft Clarity Data Export API: GET /export-data/api/v1/project-live-insights?numOfDays=1&dimension1=URL&dimension2=Device
// → [{ metricName, information: [{ URL, Device, <metric fields> }] }]. Only the last 1–3 days are available and the project
// may make 10 requests a day, so the CRM asks once a day (last 24 h) and keeps the history itself.
import { kyivToday, normPath } from "@/lib/site";

export const CLARITY_API = "https://www.clarity.ms/export-data/api/v1/project-live-insights";
export const CLARITY_QUERY = "numOfDays=1&dimension1=URL&dimension2=Device";
export const CLARITY_PROJECTS_URL = "https://clarity.microsoft.com/projects";
export const clarityHeatmapsUrl = (projectId: string | null) =>
  projectId ? `${CLARITY_PROJECTS_URL}/view/${encodeURIComponent(projectId)}/heatmaps` : CLARITY_PROJECTS_URL;
/** Scroll depth below this (%) = most visitors don't see the page → «проблема» */
export const LOW_SCROLL = 30;
/** Pages with fewer sessions are never flagged — too little data */
export const MIN_PROBLEM_SESSIONS = 5;

/** The request's Kyiv day — the once-a-day counter key */
export const clarityRequestDay = (now = new Date()) => kyivToday(now);
/** numOfDays=1 = the 24 h before the request → stored under the Kyiv day of the window's middle
 *  (the cron at ~00:00 Kyiv → the whole previous day; a manual press at 15:00 → today) */
export const clarityDataDay = (now = new Date()) => kyivToday(new Date(now.getTime() - 12 * 3_600_000));

/** One stored row: day × page × device */
export type ClarityRow = {
  url: string; device: string;
  sessions: number; botSessions: number; users: number;
  /** average scroll depth, % */ scrollDepth: number | null;
  /** average per session, s */ totalTimeSec: number | null; activeTimeSec: number | null;
  deadClicks: number; rageClicks: number; quickbacks: number; excessiveScrolls: number; scriptErrors: number; errorClicks: number;
  /** what else the API returned: % of sessions with each signal, unknown metrics' numeric fields */
  extra: Record<string, Record<string, number>>;
};

type Info = Record<string, unknown>;
const n = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const x = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(x) ? x : null;
};
const pick = (o: Info, ...keys: string[]): number | null => {
  for (const k of keys) {
    const hit = Object.keys(o).find((x) => x.toLowerCase() === k.toLowerCase());
    if (hit) { const v = n(o[hit]); if (v != null) return v; }
  }
  return null;
};
const str = (o: Info, key: string): string => {
  const hit = Object.keys(o).find((x) => x.toLowerCase() === key.toLowerCase());
  return hit && o[hit] != null ? String(o[hit]).trim() : "";
};

/** Click / scroll signal metrics → our column. The count is `subTotal` (number of events), sessions with it — `sessionsWithMetricPercentage` */
const SIGNALS = {
  DeadClickCount: "deadClicks", RageClickCount: "rageClicks", QuickbackClick: "quickbacks",
  ExcessiveScroll: "excessiveScrolls", ScriptErrorCount: "scriptErrors", ErrorClickCount: "errorClicks",
} as const;
type SignalCol = (typeof SIGNALS)[keyof typeof SIGNALS];
const SIGNAL_OF = new Map(Object.entries(SIGNALS).map(([k, v]) => [k.toLowerCase(), v]));
/** Fields that are dimensions, not numbers */
const DIM_KEYS = new Set(["url", "device", "os", "browser", "country/region", "country", "pagetitle", "referrerurl", "source", "medium", "campaign", "channel"]);

/** Clarity device value → stored key */
export const clarityDeviceKey = (d: string) => (d.trim().toLowerCase() || "other");
const DEVICE_NAMES: Record<string, string> = { mobile: "Телефон", pc: "Комп'ютер", desktop: "Комп'ютер", tablet: "Планшет", other: "Інше" };
export const clarityDeviceName = (d: string) => DEVICE_NAMES[d] ?? d;

type Acc = ClarityRow & { scrollW: number; timeW: number; activeW: number; pct: Record<string, { w: number; s: number }>; signalSessions: number };
const empty = (url: string, device: string): Acc => ({
  url, device, sessions: 0, botSessions: 0, users: 0, scrollDepth: null, totalTimeSec: null, activeTimeSec: null,
  deadClicks: 0, rageClicks: 0, quickbacks: 0, excessiveScrolls: 0, scriptErrors: 0, errorClicks: 0, extra: {},
  scrollW: 0, timeW: 0, activeW: 0, pct: {}, signalSessions: 0,
});

/**
 * The API response → rows by normalised page (no ?query, lower case — like GA4 pages) × device.
 * Rows of the same raw URL+Device are first merged across metrics; then raw URLs that normalise to the same page are
 * summed (counts) or averaged weighted by sessions (scroll depth, time, % of sessions).
 */
export function parseClarity(raw: unknown): ClarityRow[] {
  if (!Array.isArray(raw)) throw new Error("Clarity: неочікувана відповідь (не масив метрик)");
  // 1) raw URL × device
  type RawRec = { sessions: number | null; bots: number; users: number; scroll: number | null; total: number | null; active: number | null;
    sig: Partial<Record<SignalCol, number>>; sigSessions: number; pct: Record<string, number>; extra: Record<string, Record<string, number>> };
  const recs = new Map<string, RawRec>();
  const SEP = "\u0001";
  for (const m of raw as { metricName?: unknown; information?: unknown }[]) {
    const name = String(m?.metricName ?? "").trim();
    if (!name || !Array.isArray(m.information)) continue;
    const lname = name.toLowerCase();
    for (const info of m.information as Info[]) {
      if (!info || typeof info !== "object") continue;
      const k = [str(info, "URL"), clarityDeviceKey(str(info, "Device"))].join(SEP);
      let r = recs.get(k);
      if (!r) recs.set(k, (r = { sessions: null, bots: 0, users: 0, scroll: null, total: null, active: null, sig: {}, sigSessions: 0, pct: {}, extra: {} }));
      if (lname === "traffic") {
        r.sessions = (r.sessions ?? 0) + (pick(info, "totalSessionCount", "sessionsCount") ?? 0);
        r.bots += pick(info, "totalBotSessionCount") ?? 0;
        r.users += pick(info, "distinctUserCount", "distantUserCount") ?? 0;
      } else if (lname === "scrolldepth") {
        r.scroll = pick(info, "averageScrollDepth", "scrollDepth", "average");
      } else if (lname === "engagementtime") {
        r.total = pick(info, "totalTime");
        r.active = pick(info, "activeTime");
      } else if (SIGNAL_OF.has(lname)) {
        const col = SIGNAL_OF.get(lname)!;
        r.sig[col] = (r.sig[col] ?? 0) + (pick(info, "subTotal", "count") ?? 0);
        r.sigSessions = Math.max(r.sigSessions, pick(info, "sessionsCount") ?? 0);
        const p = pick(info, "sessionsWithMetricPercentage");
        if (p != null) r.pct[col] = p;
      } else {
        // anything else the API returns (new metrics) — keep its numbers
        const e = (r.extra[name] ??= {});
        for (const [f, v] of Object.entries(info)) {
          if (DIM_KEYS.has(f.toLowerCase())) continue;
          const x = n(v);
          if (x != null) e[f] = (e[f] ?? 0) + x;
        }
      }
    }
  }
  // 2) normalised page × device
  const out = new Map<string, Acc>();
  for (const [k, r] of recs) {
    const [rawUrl, device] = k.split(SEP);
    const url = normPath(rawUrl);
    const key = [url, device].join(SEP);
    let a = out.get(key);
    if (!a) out.set(key, (a = empty(url, device)));
    const s = r.sessions ?? r.sigSessions; // no Traffic row → the signals' session count
    a.sessions += s; a.botSessions += r.bots; a.users += r.users; a.signalSessions += r.sigSessions;
    const w = s || 1;
    if (r.scroll != null) { a.scrollDepth = (a.scrollDepth ?? 0) + r.scroll * w; a.scrollW += w; }
    if (r.total != null) { a.totalTimeSec = (a.totalTimeSec ?? 0) + r.total * w; a.timeW += w; }
    if (r.active != null) { a.activeTimeSec = (a.activeTimeSec ?? 0) + r.active * w; a.activeW += w; }
    for (const [col, v] of Object.entries(r.sig) as [SignalCol, number][]) a[col] += v;
    for (const [col, p] of Object.entries(r.pct)) { const x = (a.pct[col] ??= { w: 0, s: 0 }); x.s += p * w; x.w += w; }
    for (const [mn, fields] of Object.entries(r.extra)) {
      const e = (a.extra[mn] ??= {});
      for (const [f, v] of Object.entries(fields)) e[f] = (e[f] ?? 0) + v;
    }
  }
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return [...out.values()].map((a) => {
    const extra = { ...a.extra };
    const pct = Object.fromEntries(Object.entries(a.pct).map(([c, x]) => [c, r2(x.s / x.w)]));
    if (Object.keys(pct).length) extra.sessionsWithPct = pct;
    return {
      url: a.url.slice(0, 300), device: a.device.slice(0, 40),
      sessions: Math.round(a.sessions), botSessions: Math.round(a.botSessions), users: Math.round(a.users),
      scrollDepth: a.scrollW ? r2(a.scrollDepth! / a.scrollW) : null,
      totalTimeSec: a.timeW ? r2(a.totalTimeSec! / a.timeW) : null,
      activeTimeSec: a.activeW ? r2(a.activeTimeSec! / a.activeW) : null,
      deadClicks: Math.round(a.deadClicks), rageClicks: Math.round(a.rageClicks), quickbacks: Math.round(a.quickbacks),
      excessiveScrolls: Math.round(a.excessiveScrolls), scriptErrors: Math.round(a.scriptErrors), errorClicks: Math.round(a.errorClicks),
      extra,
    };
  }).sort((x, y) => y.sessions - x.sessions || x.url.localeCompare(y.url));
}

// ── report (API → page) ──
export type ClarityPage = {
  url: string; sessions: number;
  scrollDepth: number | null; activeTimeSec: number | null; totalTimeSec: number | null;
  deadClicks: number; rageClicks: number; quickbacks: number; excessiveScrolls: number; scriptErrors: number;
  /** why the page is flagged: rage / dead clicks per session above the median of pages, or scroll depth < 30% */
  problems: ("rage" | "dead" | "scroll")[];
};
export type ClarityStatus = {
  token: boolean; projectId: string | null;
  /** the first stored day = «історія з дати підключення» */
  since: string | null; lastDay: string | null;
  last: { day: string; at: string; ok: boolean; error: string | null; rows: number; dataDay: string | null } | null;
  /** today's single request is already used */
  usedToday: boolean;
};
export type ClarityReport = {
  status: ClarityStatus;
  device: string | null;
  devices: { key: string; sessions: number }[];
  total: Omit<ClarityPage, "url" | "problems">;
  medians: { deadRate: number; rageRate: number };
  pages: ClarityPage[];
};

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
/** Flags pages (≥ MIN_PROBLEM_SESSIONS sessions): rage / dead clicks per session above the median of pages with sessions, or scroll depth < 30% */
export function flagProblems(pages: Omit<ClarityPage, "problems">[]): { pages: ClarityPage[]; medians: ClarityReport["medians"] } {
  const live = pages.filter((p) => p.sessions >= MIN_PROBLEM_SESSIONS);
  const deadRate = median(live.map((p) => p.deadClicks / p.sessions));
  const rageRate = median(live.map((p) => p.rageClicks / p.sessions));
  return {
    medians: { deadRate, rageRate },
    pages: pages.map((p) => {
      const problems: ClarityPage["problems"] = [];
      if (p.sessions < MIN_PROBLEM_SESSIONS) return { ...p, problems };
      if (p.sessions > 0 && p.rageClicks > 0 && p.rageClicks / p.sessions > rageRate) problems.push("rage");
      if (p.sessions > 0 && p.deadClicks > 0 && p.deadClicks / p.sessions > deadRate) problems.push("dead");
      if (p.scrollDepth != null && p.scrollDepth < LOW_SCROLL) problems.push("scroll");
      return { ...p, problems };
    }),
  };
}
export const PROBLEM_LABEL: Record<ClarityPage["problems"][number], string> = {
  rage: "злі кліки вище медіани", dead: "мертві кліки вище медіани", scroll: `доскролюють < ${LOW_SCROLL}%`,
};

