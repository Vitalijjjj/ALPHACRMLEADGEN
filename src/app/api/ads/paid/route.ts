import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { paidReport, PaidTypeNotFound } from "@/lib/paidTrafficServer";
import { isDayKey } from "@/lib/seo";
import { kyivToday } from "@/lib/site";

// «Платний трафік» → one traffic type (?type=Таргет) for from / to (YYYY-MM-DD, inclusive, Kyiv days).
export async function GET(req: NextRequest) {
  const gate = await requireAccess("ads");
  if ("error" in gate) return gate.error;
  const sp = req.nextUrl.searchParams;
  const today = kyivToday();
  const from = isDayKey(sp.get("from")) ? sp.get("from")! : `${today.slice(0, 7)}-01`;
  const to = isDayKey(sp.get("to")) ? sp.get("to")! : today;
  if (from > to) return NextResponse.json({ error: "from > to" }, { status: 400 });
  try {
    return NextResponse.json(await paidReport(sp.get("type") ?? "", from, to));
  } catch (e) {
    if (e instanceof PaidTypeNotFound) return NextResponse.json({ error: "Такого типу трафіку немає" }, { status: 404 });
    throw e;
  }
}
