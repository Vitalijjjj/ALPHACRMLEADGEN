// Thin read-only Google Search Console client (service account, JWT). Ported from the marketing CRM (services/gscApi.ts).
// Key: GSC_SA_KEY (base64 of the JSON, Vercel) or GSC_SA_FILE (path to the JSON, local Mac).
// The key's contents are never logged or returned — only client_email.
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

export const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const API = "https://www.googleapis.com/webmasters/v3";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export class GscApiError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

export type GscKeyInfo =
  | { state: "no_env" }
  | { state: "no_file" }
  | { state: "bad_file"; reason: string }
  | { state: "ok"; email: string };

type Key = { client_email: string; private_key: string };

function loadKey(): { info: GscKeyInfo; key?: Key } {
  let raw: string | null = null;
  const b64 = process.env.GSC_SA_KEY?.trim();
  if (b64) {
    try { raw = b64.startsWith("{") ? b64 : Buffer.from(b64, "base64").toString("utf8"); } catch { return { info: { state: "bad_file", reason: "GSC_SA_KEY — не base64" } }; }
  } else {
    const p0 = process.env.GSC_SA_FILE?.trim();
    if (!p0) return { info: { state: "no_env" } };
    const path = p0 === "~" || p0.startsWith("~/") ? homedir() + p0.slice(1) : p0;
    try { raw = readFileSync(path, "utf8"); } catch { return { info: { state: "no_file" } }; }
  }
  try {
    const k = JSON.parse(raw) as Partial<Key> & { type?: string };
    if (k.type !== "service_account" || !k.client_email || !k.private_key) return { info: { state: "bad_file", reason: "Це не JSON-ключ службового акаунта" } };
    return { info: { state: "ok", email: k.client_email }, key: k as Key };
  } catch {
    return { info: { state: "bad_file", reason: "Ключ не є правильним JSON" } };
  }
}
export const keyInfo = (): GscKeyInfo => loadKey().info;
export const gscConfigured = () => keyInfo().state === "ok";

const b64url = (v: string | Buffer) => Buffer.from(v).toString("base64url");
const cached = new Map<string, { token: string; until: number }>();

/** OAuth token of the service account for one scope (Search Console, Analytics Data, …); cached per scope */
export async function googleAccessToken(scope: string = GSC_SCOPE): Promise<string> {
  const hit = cached.get(scope);
  if (hit && hit.until > Date.now() + 60_000) return hit.token;
  const { key } = loadKey();
  if (!key) throw new GscApiError("Ключ службового акаунта Google не підключено");
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ iss: key.client_email, scope, aud: TOKEN_URL, iat: now, exp: now + 3600 }));
  const sig = createSign("RSA-SHA256").update(`${head}.${body}`).sign(key.private_key).toString("base64url");
  const res = await fetch(TOKEN_URL, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(20_000),
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${body}.${sig}` }),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!res.ok || !j.access_token) throw new GscApiError(`Google не видав токен: ${j.error_description ?? j.error ?? res.status}`, res.status);
  cached.set(scope, { token: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 });
  return j.access_token;
}
const accessToken = () => googleAccessToken(GSC_SCOPE);

async function call<T>(url: string, init: RequestInit = {}, retries = 2): Promise<T> {
  const token = await accessToken();
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(40_000), headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}`, "content-type": "application/json" } });
  if ((res.status === 429 || res.status >= 500) && retries > 0) {
    await new Promise((r) => setTimeout(r, 1500 * (3 - retries)));
    return call<T>(url, init, retries - 1);
  }
  const j = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & T;
  if (!res.ok) throw new GscApiError(j.error?.message ?? `Search Console: HTTP ${res.status}`, res.status);
  return j;
}

export type GscSiteEntry = { siteUrl: string; permissionLevel: string };
export async function listProperties(): Promise<GscSiteEntry[]> {
  const j = await call<{ siteEntry?: GscSiteEntry[] }>(`${API}/sites`);
  return j.siteEntry ?? [];
}

export type GscDimension = "date" | "query" | "page" | "country" | "device";
export type GscApiRow = { keys: string[]; clicks: number; impressions: number; ctr: number; position: number };
/** All rows for a range (paged by 25 000) */
export async function queryAnalytics(property: string, o: { from: string; to: string; dimensions: GscDimension[]; maxRows?: number }): Promise<GscApiRow[]> {
  const out: GscApiRow[] = [];
  const max = o.maxRows ?? 200_000;
  for (let start = 0; out.length < max; start += 25_000) {
    const j = await call<{ rows?: GscApiRow[] }>(`${API}/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
      method: "POST",
      body: JSON.stringify({ startDate: o.from, endDate: o.to, dimensions: o.dimensions, rowLimit: 25_000, startRow: start, dataState: "final", type: "web" }),
    });
    const rows = j.rows ?? [];
    out.push(...rows);
    if (rows.length < 25_000) break;
  }
  return out;
}
