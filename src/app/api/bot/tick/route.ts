import { NextRequest, NextResponse } from "next/server";
import { runTick } from "@/lib/ownerBotServer";

export const maxDuration = 60;

// The owner bot's clock: meeting / task reminders, «Закинь клієнту», the morning plan. Idempotent (table BotSent):
// call it every 5 minutes — twice in a row sends nothing new. Protected: `Authorization: Bearer $CRON_SECRET`.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const r = await runTick(new Date());
  return NextResponse.json({ ok: true, ...r });
}
export const POST = GET;
