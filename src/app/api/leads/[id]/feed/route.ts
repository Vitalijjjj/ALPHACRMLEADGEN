import { NextRequest, NextResponse } from "next/server";
import { canSeeDeal, requireAccess } from "@/lib/messenger/adapter";
import { leadFeed } from "@/lib/leadFeedServer";
import { parseFeedKinds } from "@/lib/leadFeed";

// GET ?kinds=call,message,kp,contact,stage,note — «Стрічка» ліда: одна хронологія, новіші зверху. Лише для того, хто бачить лід.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { access, error } = await requireAccess();
  if (error) return error;
  const { id } = await params;
  if (!(await canSeeDeal(access, id))) return NextResponse.json({ error: "Немає доступу" }, { status: 403 });
  const items = await leadFeed(access, id, parseFeedKinds(req.nextUrl.searchParams.get("kinds")));
  return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
}
