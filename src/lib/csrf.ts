// CSRF for the API: a browser request that changes something (POST / PUT / PATCH / DELETE) must come from the CRM's own pages.
// Browsers always send Origin (and Sec-Fetch-Site) on such requests; servers (site webhook, workers, bots, kp-track.php) send
// neither and authenticate with their secrets — they pass. The session cookie is SameSite=Lax as well; this is the second lock.
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

export function crossSiteWrite(h: { method: string; origin: string | null; secFetchSite: string | null; host: string | null }, allowedHosts: string[] = []): boolean {
  if (SAFE.has(h.method.toUpperCase())) return false;
  if (h.secFetchSite === "cross-site") return true;
  if (!h.origin) return false;
  if (h.origin === "null") return true; // sandboxed iframe / file: — never our page
  let host: string;
  try { host = new URL(h.origin).host.toLowerCase(); } catch { return true; }
  const ok = new Set([h.host, ...allowedHosts].filter(Boolean).map((x) => x!.toLowerCase()));
  return !ok.has(host);
}

/** hosts of APP_URL / NEXTAUTH_URL / AUTH_URL — the CRM may sit behind a proxy that rewrites Host */
export function appHosts(env: Record<string, string | undefined> = process.env): string[] {
  return [env.APP_URL, env.NEXTAUTH_URL, env.AUTH_URL].flatMap((u) => { try { return u ? [new URL(u).host] : []; } catch { return []; } });
}
