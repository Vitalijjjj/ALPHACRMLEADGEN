import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/accessServer";
import { runAdsFeedSync } from "@/lib/adsFeedServer";

export const maxDuration = 60;

// Google Sheet «FB → CRM» → AdDaily. Vercel cron (GET with `Authorization: Bearer $CRON_SECRET`) once a day,
// or the owner's «Оновити» button (POST). Idempotent: the days present in the sheet are rewritten as a whole.
async function allowed(req: NextRequest): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") === `Bearer ${secret}`) return true;
  const access = await getAccess();
  return !!access?.owner;
}

async function run(req: NextRequest) {
  if (!(await allowed(req))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const r = await runAdsFeedSync();
  return NextResponse.json(r, { status: r.ok ? 200 : r.error?.includes("не підключено") ? 400 : 502 });
}

export const GET = run;
export const POST = run;
