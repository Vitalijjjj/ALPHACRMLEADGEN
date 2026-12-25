import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema } from "@/lib/db";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { kpHtml } from "@/lib/kpServer";

// GET — «Прев'ю» (the page the client gets, without tracking; works before publishing too),
// ?mode=print — the same deck 16:9 for «Скачати PDF» (the browser's «Save as PDF»), ?mode=edit&slide=<id> — one slide in the editor.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireAccess();
  if ("error" in g) return g.error;
  const { id } = await params;
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id }, select: { funnelId: true } });
  if (!lead) return NextResponse.json({ error: "Угоду не знайдено" }, { status: 404 });
  const mode = req.nextUrl.searchParams.get("mode");
  if (!canLead(g.access, g.settings, lead.funnelId, mode === "edit" ? "edit" : "view")) return forbidden();
  const m = mode === "print" ? "print" : mode === "edit" ? "edit" : "preview";
  const r = await kpHtml(id, m, req.nextUrl.searchParams.get("slide") ?? undefined);
  if (!r) return NextResponse.json({ error: "Угоду не знайдено" }, { status: 404 });
  const html = m === "preview" && r.missing.length ? r.html.replace("<body>", `<body><div style="position:fixed;z-index:9;left:0;right:0;top:0;padding:10px 16px;background:#b91c1c;color:#fff;font:600 14px system-ui">Прев'ю · КП не буде опубліковано: бракує ${r.missing.join(", ")}</div>`) : r.html;
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" } });
}
