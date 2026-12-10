import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { paidSummary } from "@/lib/paidTrafficServer";
import { isDayKey } from "@/lib/seo";
import { kyivToday } from "@/lib/site";

// «Платний трафік» overview: totals of every traffic type for from / to.
export async function GET(req: NextRequest) {
  const gate = await requireAccess("ads");
  if ("error" in gate) return gate.error;
  const sp = req.nextUrl.searchParams;
  const today = kyivToday();
  const from = isDayKey(sp.get("from")) ? sp.get("from")! : `${today.slice(0, 7)}-01`;
  const to = isDayKey(sp.get("to")) ? sp.get("to")! : today;
  if (from > to) return NextResponse.json({ error: "from > to" }, { status: 400 });
  return NextResponse.json(await paidSummary(from, to));
}
