import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema } from "@/lib/db";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { getKp, kpInput, newSlug } from "@/lib/kpServer";
import { kpMissing, renderKpHtml } from "@/lib/kp";

// GET — «Прев'ю»: the same page the client gets, without tracking, rendered for the owner (works before publishing too).
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireAccess();
  if ("error" in g) return g.error;
  const { id } = await params;
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id }, select: { funnelId: true } });
  if (!lead) return NextResponse.json({ error: "Угоду не знайдено" }, { status: 404 });
  if (!canLead(g.access, g.settings, lead.funnelId, "view")) return forbidden();
  const built = await kpInput(id, (await getKp(id))?.slug ?? newSlug());
  if (!built) return NextResponse.json({ error: "Угоду не знайдено" }, { status: 404 });
  const missing = kpMissing(built.input, built.confirmed);
  const html = renderKpHtml(built.input, { preview: true }).replace("<body>", missing.length ? `<body><div style="position:fixed;z-index:9;left:0;right:0;top:0;padding:10px 16px;background:#b91c1c;color:#fff;font:600 14px system-ui">Прев'ю · КП не буде опубліковано: бракує ${missing.join(", ")}</div>` : "<body>");
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" } });
}
