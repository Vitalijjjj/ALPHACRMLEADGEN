import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { cachedPreview, fetchPreview, isCaseUrl, resetPreview } from "@/lib/casePreviewServer";
import { RETRY_AFTER_MS } from "@/lib/casePreview";

export const maxDuration = 15;

// GET ?url=<case url>: the cached screenshot of a case site (fetched once from mShots by the server); 404 while it renders.
export async function GET(req: NextRequest) {
  const gate = await requireAccess("cases");
  if ("error" in gate) return gate.error;
  const url = req.nextUrl.searchParams.get("url") ?? "";
  if (!url || !(await isCaseUrl(url))) return NextResponse.json({ error: "Не кейс" }, { status: 404 });
  const hit = (await cachedPreview(url)) ?? (await fetchPreview(url));
  if (!hit) return new NextResponse(null, { status: 404, headers: { "Cache-Control": "no-store", "Retry-After": String(RETRY_AFTER_MS / 1000) } });
  return new NextResponse(new Uint8Array(hit.img), { headers: { "Content-Type": hit.contentType, "Cache-Control": "private, max-age=604800, immutable" } });
}

// POST {url}: «Оновити превʼю»
export async function POST(req: NextRequest) {
  const gate = await requireAccess("cases");
  if ("error" in gate) return gate.error;
  const { url } = (await req.json().catch(() => ({}))) as { url?: string };
  if (!url || !(await isCaseUrl(url))) return NextResponse.json({ error: "Не кейс" }, { status: 404 });
  await resetPreview(url);
  const hit = await fetchPreview(url);
  return NextResponse.json({ ok: true, ready: !!hit, v: hit ? hit.fetchedAt.getTime() : null });
}
