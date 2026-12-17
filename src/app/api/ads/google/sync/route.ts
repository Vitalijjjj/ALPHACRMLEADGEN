import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/accessServer";
import { runGoogleAdsSync } from "@/lib/gadsFeedServer";

export const maxDuration = 60;

// Google Sheet «Google → CRM» / «Google запити» / «GA зміни» / «GA аудит…» → GAds* tables. Daily: inside /api/site/sync
// (its last step, no separate cron); here: the owner's «Оновити» (POST) or a GET with `Authorization: Bearer $CRON_SECRET`. Idempotent. Reads the sheet only.
async function allowed(req: NextRequest): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") === `Bearer ${secret}`) return true;
  const access = await getAccess();
  return !!access?.owner;
}

async function run(req: NextRequest) {
  if (!(await allowed(req))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const r = await runGoogleAdsSync();
  return NextResponse.json(r, { status: r.ok ? 200 : r.error?.includes("не підключено") ? 400 : 502 });
}

export const GET = run;
export const POST = run;
