// Thin read-only Google Analytics Data API (GA4) client — the same service account as Search Console (src/lib/gscApi.ts).
import { GscApiError, googleAccessToken } from "@/lib/gscApi";

export const GA4_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
const API = "https://analyticsdata.googleapis.com/v1beta";

export class Ga4ApiError extends GscApiError {}
export const ga4PropertyId = () => process.env.GA4_PROPERTY_ID?.trim().replace(/^properties\//, "") || null;

async function call<T>(path: string, init: RequestInit = {}, retries = 2): Promise<T> {
  const token = await googleAccessToken(GA4_SCOPE);
  const res = await fetch(`${API}/${path}`, { ...init, signal: AbortSignal.timeout(30_000), headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}`, "content-type": "application/json" } });
  if ((res.status === 429 || res.status >= 500) && retries > 0) {
    await new Promise((r) => setTimeout(r, 1500 * (3 - retries)));
    return call<T>(path, init, retries - 1);
  }
  const j = (await res.json().catch(() => ({}))) as { error?: { message?: string; status?: string } } & T;
  if (!res.ok) throw new Ga4ApiError(j.error?.message ?? `Google Analytics: HTTP ${res.status}`, res.status);
  return j;
}

/** API names of every dimension the property offers (standard + registered custom) */
export async function availableDimensions(property: string): Promise<string[]> {
  const j = await call<{ dimensions?: { apiName: string }[] }>(`properties/${property}/metadata`);
  return (j.dimensions ?? []).map((d) => d.apiName);
}

/** API names of the property's registered custom dimensions («customEvent:form», …) */
export async function customDimensions(property: string): Promise<string[]> {
  const j = await call<{ dimensions?: { apiName: string; customDefinition?: boolean }[] }>(`properties/${property}/metadata`);
  return (j.dimensions ?? []).filter((d) => d.customDefinition).map((d) => d.apiName);
}

export type Ga4Row = { dims: string[]; mets: number[] };
export type Ga4Request = {
  from: string; to: string; dimensions: string[]; metrics: string[];
  /** only these event names (eventName IN …) */
  events?: string[];
  /** called with GA4's propertyQuota of each page (asks for it via returnPropertyQuota) */
  onQuota?: (quota: unknown) => void;
};
type ApiReport = { propertyQuota?: unknown; rows?: { dimensionValues?: { value?: string }[]; metricValues?: { value?: string }[] }[]; rowCount?: number };

/** Whole-period totals for up to 4 date ranges per request → one metrics array per range (zeros when GA4 has no rows) */
export async function runPeriodTotals(property: string, ranges: { from: string; to: string }[], metrics: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < ranges.length; i += 4) {
    const part = ranges.slice(i, i + 4);
    const j = await call<ApiReport>(`properties/${property}:runReport`, {
      method: "POST",
      body: JSON.stringify({ dateRanges: part.map((r, k) => ({ startDate: r.from, endDate: r.to, name: `r${k}` })), metrics: metrics.map((name) => ({ name })) }),
    });
    const by = new Map<string, number[]>();
    for (const r of j.rows ?? []) by.set(r.dimensionValues?.[0]?.value ?? "r0", (r.metricValues ?? []).map((m) => Number(m.value ?? 0) || 0));
    part.forEach((_, k) => out.push(by.get(`r${k}`) ?? metrics.map(() => 0)));
  }
  return out;
}

/** runReport, all rows (paged by 100 000). Dates come as «YYYYMMDD» → turned into «YYYY-MM-DD». */
export async function runReport(property: string, q: Ga4Request): Promise<Ga4Row[]> {
  const out: Ga4Row[] = [];
  const LIMIT = 100_000;
  const dateIdx = q.dimensions.indexOf("date");
  for (let offset = 0; ; offset += LIMIT) {
    const j = await call<ApiReport>(`properties/${property}:runReport`, {
      method: "POST",
      body: JSON.stringify({
        dateRanges: [{ startDate: q.from, endDate: q.to }],
        dimensions: q.dimensions.map((name) => ({ name })),
        metrics: q.metrics.map((name) => ({ name })),
        ...(q.events ? { dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: q.events } } } } : {}),
        limit: LIMIT, offset,
        ...(q.onQuota ? { returnPropertyQuota: true } : {}),
      }),
    });
    if (q.onQuota && j.propertyQuota) q.onQuota(j.propertyQuota);
    for (const r of j.rows ?? []) {
      const dims = (r.dimensionValues ?? []).map((d) => d.value ?? "");
      if (dateIdx >= 0) { const d = dims[dateIdx]; dims[dateIdx] = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`; }
      out.push({ dims, mets: (r.metricValues ?? []).map((m) => Number(m.value ?? 0) || 0) });
    }
    if (!j.rows?.length || offset + LIMIT >= (j.rowCount ?? 0)) break;
  }
  return out;
}
