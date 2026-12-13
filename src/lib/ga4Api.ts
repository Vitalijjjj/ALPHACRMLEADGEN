// Thin read-only Google Analytics Data API (GA4) client — the same service account as Search Console (src/lib/gscApi.ts).
import { GscApiError, googleAccessToken } from "@/lib/gscApi";
import { MIN_RETRY_MS, TimeBudgetError, requestTimeoutMs, type Budget } from "@/lib/timeBudget";

export const GA4_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
const API = "https://analyticsdata.googleapis.com/v1beta";

export class Ga4ApiError extends GscApiError {}
export const ga4PropertyId = () => process.env.GA4_PROPERTY_ID?.trim().replace(/^properties\//, "") || null;

/** what a request needs from the outside — injectable, so tests run with a fake GA4 and a fake clock */
export type Ga4Io = { fetch: typeof fetch; token: () => Promise<string>; sleep: (ms: number) => Promise<void>; timeout: (ms: number) => AbortSignal };
const realIo: Ga4Io = {
  fetch: (url, init) => fetch(url, init),
  token: () => googleAccessToken(GA4_SCOPE),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  timeout: (ms) => AbortSignal.timeout(ms),
};

/**
 * One GA4 request. With a `budget`: the timeout is min(30 s, left − 5 s) (no time → TimeBudgetError), and a retry after 429 / 5xx
 * starts only when more than 10 s is left. Without a budget — as before: 30 s, two retries.
 */
export async function ga4Call<T>(path: string, init: RequestInit = {}, opts: { retries?: number; budget?: Budget; io?: Ga4Io } = {}): Promise<T> {
  const { retries = 2, budget, io = realIo } = opts;
  const timeoutMs = requestTimeoutMs(budget);
  if (timeoutMs < 1_000) throw new TimeBudgetError("GA4 request");
  const token = await io.token();
  const res = await io.fetch(`${API}/${path}`, { ...init, signal: io.timeout(timeoutMs), headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}`, "content-type": "application/json" } });
  if ((res.status === 429 || res.status >= 500) && retries > 0) {
    if (budget && budget.left() <= MIN_RETRY_MS) throw new TimeBudgetError("GA4 retry");
    await io.sleep(1500 * (3 - retries));
    return ga4Call<T>(path, init, { retries: retries - 1, budget, io });
  }
  const j = (await res.json().catch(() => ({}))) as { error?: { message?: string; status?: string } } & T;
  if (!res.ok) throw new Ga4ApiError(j.error?.message ?? `Google Analytics: HTTP ${res.status}`, res.status);
  return j;
}
const call = <T>(path: string, init: RequestInit = {}, budget?: Budget) => ga4Call<T>(path, init, { budget });

/** API names of every dimension the property offers (standard + registered custom) */
export async function availableDimensions(property: string, budget?: Budget): Promise<string[]> {
  const j = await call<{ dimensions?: { apiName: string }[] }>(`properties/${property}/metadata`, {}, budget);
  return (j.dimensions ?? []).map((d) => d.apiName);
}

/** API names of the property's registered custom dimensions («customEvent:form», …) */
export async function customDimensions(property: string, budget?: Budget): Promise<string[]> {
  const j = await call<{ dimensions?: { apiName: string; customDefinition?: boolean }[] }>(`properties/${property}/metadata`, {}, budget);
  return (j.dimensions ?? []).filter((d) => d.customDefinition).map((d) => d.apiName);
}

export type Ga4Row = { dims: string[]; mets: number[] };
export type Ga4Request = {
  from: string; to: string; dimensions: string[]; metrics: string[];
  /** only these event names (eventName IN …) */
  events?: string[];
  /** called with GA4's propertyQuota of each page (asks for it via returnPropertyQuota) */
  onQuota?: (quota: unknown) => void;
  /** every request asks this budget for its timeout; the next page starts only with ≥ 10 s left */
  budget?: Budget;
  /** called when the next page was NOT fetched for lack of time — the rows returned are only the first pages */
  onPartial?: () => void;
};
export type ApiReport = { propertyQuota?: unknown; rows?: { dimensionValues?: { value?: string }[]; metricValues?: { value?: string }[] }[]; rowCount?: number };

/** Whole-period totals for up to 4 date ranges per request → one metrics array per range (zeros when GA4 has no rows) */
export async function runPeriodTotals(property: string, ranges: { from: string; to: string }[], metrics: string[], budget?: Budget): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < ranges.length; i += 4) {
    const part = ranges.slice(i, i + 4);
    const j = await call<ApiReport>(`properties/${property}:runReport`, {
      method: "POST",
      body: JSON.stringify({ dateRanges: part.map((r, k) => ({ startDate: r.from, endDate: r.to, name: `r${k}` })), metrics: metrics.map((name) => ({ name })) }),
    }, budget);
    const by = new Map<string, number[]>();
    for (const r of j.rows ?? []) by.set(r.dimensionValues?.[0]?.value ?? "r0", (r.metricValues ?? []).map((m) => Number(m.value ?? 0) || 0));
    part.forEach((_, k) => out.push(by.get(`r${k}`) ?? metrics.map(() => 0)));
  }
  return out;
}

/** Pages of a report → rows. `fetchPage(offset)` is the only thing that talks to GA4 (so tests can fake it). */
export async function pageReport(fetchPage: (offset: number) => Promise<ApiReport>, q: Pick<Ga4Request, "dimensions" | "onQuota" | "budget" | "onPartial">): Promise<Ga4Row[]> {
  const out: Ga4Row[] = [];
  const dateIdx = q.dimensions.indexOf("date");
  for (let offset = 0; ; offset += REPORT_PAGE) {
    // the first page always goes (the caller checked the budget); the next ones only with time to spare
    if (offset > 0 && q.budget && q.budget.left() < MIN_RETRY_MS) { q.onPartial?.(); break; }
    const j = await fetchPage(offset);
    if (q.onQuota && j.propertyQuota) q.onQuota(j.propertyQuota);
    for (const r of j.rows ?? []) {
      const dims = (r.dimensionValues ?? []).map((d) => d.value ?? "");
      if (dateIdx >= 0) { const d = dims[dateIdx]; dims[dateIdx] = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`; }
      out.push({ dims, mets: (r.metricValues ?? []).map((m) => Number(m.value ?? 0) || 0) });
    }
    if (!j.rows?.length || offset + REPORT_PAGE >= (j.rowCount ?? 0)) break;
  }
  return out;
}
const REPORT_PAGE = 100_000;

/** runReport, all rows (paged by 100 000). Dates come as «YYYYMMDD» → turned into «YYYY-MM-DD». */
export function runReport(property: string, q: Ga4Request): Promise<Ga4Row[]> {
  return pageReport((offset) => call<ApiReport>(`properties/${property}:runReport`, {
    method: "POST",
    body: JSON.stringify({
      dateRanges: [{ startDate: q.from, endDate: q.to }],
      dimensions: q.dimensions.map((name) => ({ name })),
      metrics: q.metrics.map((name) => ({ name })),
      ...(q.events ? { dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: q.events } } } } : {}),
      limit: REPORT_PAGE, offset,
      ...(q.onQuota ? { returnPropertyQuota: true } : {}),
    }),
  }, q.budget), q);
}
