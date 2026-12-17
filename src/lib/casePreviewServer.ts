// Preview cache for «Кейси»: table CasePreview (created lazily; no personal data — a public site address and its picture).
import { db } from "@/lib/db";
import { isRealShot, mshotsUrl, publicSiteUrl } from "@/lib/casePreview";
import { normUrl } from "@/lib/caseUrl";

let ready: Promise<unknown> | null = null;
export function ensurePreviewTable() {
  ready ??= db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "CasePreview" (
    "url" TEXT PRIMARY KEY, "img" BYTEA, "contentType" TEXT, "status" TEXT NOT NULL DEFAULT 'pending',
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT now(), "attempts" INTEGER NOT NULL DEFAULT 0)`).catch((e) => { ready = null; throw e; });
  return ready;
}

/** only addresses that ARE cases (a project's caseUrl or a hand-added case) — the route never fetches arbitrary sites */
export async function isCaseUrl(url: string): Promise<boolean> {
  const n = normUrl(url) ?? url;
  const [a, b] = await Promise.all([
    db.lead.count({ where: { caseUrl: { in: [url, n] } } }),
    db.caseLink.count({ where: { url: { in: [url, n] } } }),
  ]);
  return a + b > 0;
}

type Cached = { img: Buffer; contentType: string; fetchedAt: Date };
export async function cachedPreview(url: string): Promise<Cached | null> {
  await ensurePreviewTable();
  const r = await db.$queryRaw<{ img: Buffer | null; contentType: string | null; status: string; fetchedAt: Date }[]>`
    SELECT "img", "contentType", "status", "fetchedAt" FROM "CasePreview" WHERE "url" = ${url}`;
  const x = r[0];
  return x && x.status === "ok" && x.img && x.contentType ? { img: Buffer.from(x.img), contentType: x.contentType, fetchedAt: x.fetchedAt } : null;
}

/** asks mShots (server → mShots, the site address only); stores a real shot; returns it or null (still rendering / failed) */
export async function fetchPreview(url: string, fetcher: typeof fetch = fetch): Promise<Cached | null> {
  const site = publicSiteUrl(url);
  if (!site) return null;
  await ensurePreviewTable();
  let res: Response;
  try { res = await fetcher(mshotsUrl(site), { redirect: "follow", headers: { "User-Agent": "CRM-cases-preview" }, signal: AbortSignal.timeout(8000), cache: "no-store" }); }
  catch { return null; }
  const ct = res.headers.get("content-type");
  const buf = Buffer.from(await res.arrayBuffer());
  if (!res.ok || !isRealShot(ct, buf.length)) {
    await db.$executeRaw`INSERT INTO "CasePreview" ("url","status","fetchedAt","attempts") VALUES (${url}, 'pending', now(), 1)
      ON CONFLICT ("url") DO UPDATE SET "attempts" = "CasePreview"."attempts" + 1 WHERE "CasePreview"."status" <> 'ok'`;
    return null;
  }
  const now = new Date();
  await db.$executeRaw`INSERT INTO "CasePreview" ("url","img","contentType","status","fetchedAt","attempts") VALUES (${url}, ${buf}, ${ct}, 'ok', ${now}, 1)
    ON CONFLICT ("url") DO UPDATE SET "img" = EXCLUDED."img", "contentType" = EXCLUDED."contentType", "status" = 'ok', "fetchedAt" = EXCLUDED."fetchedAt", "attempts" = 0`;
  return { img: buf, contentType: ct!, fetchedAt: now };
}

/** «Оновити превʼю»: forget the cached picture (the next view fetches a fresh one; mShots is asked to re-render) */
export async function resetPreview(url: string, fetcher: typeof fetch = fetch) {
  await ensurePreviewTable();
  await db.$executeRaw`DELETE FROM "CasePreview" WHERE "url" = ${url}`;
  const site = publicSiteUrl(url);
  if (site) await fetcher(`${mshotsUrl(site)}&requeue=true`, { signal: AbortSignal.timeout(8000), cache: "no-store" }).catch(() => null);
}

/** when each case's picture was cached (for ?v= in the <img src>) */
export async function previewVersions(urls: string[]): Promise<Record<string, number>> {
  if (!urls.length) return {};
  await ensurePreviewTable();
  const r = await db.$queryRaw<{ url: string; fetchedAt: Date }[]>`SELECT "url", "fetchedAt" FROM "CasePreview" WHERE "status" = 'ok' AND "url" = ANY(${urls})`;
  return Object.fromEntries(r.map((x) => [x.url, x.fetchedAt.getTime()]));
}
