// «Кейси» → site preview thumbnails (night 17.12, block 8). Pure helpers.
// Source: WordPress mShots (https://s.wordpress.com/mshots/v1/<url>?w=600) fetched by OUR server and cached in our DB:
//  · only the public site address of a finished project leaves the CRM (no cookies, no referrer of the CRM page, no lead data);
//  · the browser loads the picture from /api/cases/preview — always our domain, cached (one fetch per site, not per view);
//  · mShots answers with a placeholder GIF while it renders a new site → not cached; the next view asks again.
// Why not a local Playwright: Vercel functions have no browser (a chromium layer is ~60 MB and slow cold starts); a separate
// server just for screenshots is a new thing to keep alive. Its pros (any size, logged-in pages, no third party) don't matter here.
export const PREVIEW_W = 600;
export const PREVIEW_H = 450; // mShots default ratio 4:3 at w=600
export const RETRY_AFTER_MS = 60_000; // a placeholder answer: try again after a minute

export const mshotsUrl = (siteUrl: string) => `https://s.wordpress.com/mshots/v1/${encodeURIComponent(siteUrl)}?w=${PREVIEW_W}&h=${PREVIEW_H}`;

/** only public http(s) sites with a dot in the host; no IPs, localhost, credentials or ports — this is what may go to mShots */
export function publicSiteUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port) return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes(".") || h === "localhost" || /^[\d.]+$/.test(h) || h.includes(":") || /\.(local|internal|lan)$/.test(h)) return null;
  u.hash = "";
  return u.toString();
}

/** a real screenshot (jpeg/png of a sane size), not the «generating» GIF */
export const isRealShot = (contentType: string | null, bytes: number) => /image\/(jpe?g|png|webp)/i.test(contentType ?? "") && bytes > 2_000;

/** the <img src> of a case: versioned by when it was cached, so «Оновити превʼю» busts the browser cache */
export const previewSrc = (siteUrl: string, v?: string | number | null) => `/api/cases/preview?url=${encodeURIComponent(siteUrl)}${v ? `&v=${v}` : ""}`;
