import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getFx } from "@/lib/fxServer";
import { rateOn } from "@/lib/financeServer";

// GET — stored NBU rate (fetched once after server start); ?currency=EUR&date=YYYY-MM-DD — НБУ on that day.
// POST — ask NBU again («Оновити»).
export async function GET(req: Request) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = new URL(req.url).searchParams;
  const currency = q.get("currency"), date = q.get("date");
  if ((currency === "EUR" || currency === "USD") && date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ currency, date, rate: await rateOn(currency, new Date(`${date}T12:00`)) });
  }
  return NextResponse.json(await getFx());
}

export async function POST() {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await getFx({ refresh: true }));
  } catch (e) {
    return NextResponse.json({ error: "НБУ не відповідає", detail: String(e) }, { status: 502 });
  }
}
