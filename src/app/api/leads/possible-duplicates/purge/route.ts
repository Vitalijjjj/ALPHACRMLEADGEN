import { NextRequest, NextResponse } from "next/server";
import { purgeMerges } from "@/lib/possibleDuplicatesServer";

// Нічна задача (Vercel cron, `Authorization: Bearer $CRON_SECRET`): остаточно видаляє архів об'єднань лідів, старших за 30 днів.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ ok: true, purged: await purgeMerges() });
}
