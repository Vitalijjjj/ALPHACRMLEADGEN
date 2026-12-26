import { NextRequest, NextResponse } from "next/server";
import { canSeeDeal, requireAccess } from "@/lib/messenger/adapter";
import { FEED_PAGE, leadFeed } from "@/lib/leadFeedServer";
import { parseFeedKinds } from "@/lib/leadFeed";

// GET ?kinds=call,message,kp,contact,stage,note&before=<ISO>&limit=50 — «Стрічка» ліда: одна хронологія, новіші зверху, сторінками
// по 50 (before — час найстаршого показаного). Лише для того, хто бачить лід.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { access, error } = await requireAccess();
  if (error) return error;
  const { id } = await params;
  if (!(await canSeeDeal(access, id))) return NextResponse.json({ error: "Немає доступу" }, { status: 403 });
  const sp = req.nextUrl.searchParams;
  const b = sp.get("before"), before = b && !Number.isNaN(Date.parse(b)) ? new Date(b) : null;
  const page = await leadFeed(access, id, parseFeedKinds(sp.get("kinds")), { before, limit: Number(sp.get("limit")) || FEED_PAGE });
  return NextResponse.json(page, { headers: { "Cache-Control": "no-store" } });
}
