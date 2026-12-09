import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/accessServer";
import { runClaritySync } from "@/lib/clarityServer";

export const maxDuration = 60;

// Microsoft Clarity → CRM. Vercel cron (GET with `Authorization: Bearer $CRON_SECRET`) once a day,
// or the owner's «Оновити» button (POST). At most ONE request to Clarity per Kyiv day (counter in ClarityFetch) —
// repeated presses return `skipped: true` without calling Clarity.
async function allowed(req: NextRequest): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") === `Bearer ${secret}`) return true;
  const access = await getAccess();
  return !!access?.owner;
}

async function run(req: NextRequest) {
  if (!(await allowed(req))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const r = await runClaritySync();
  return NextResponse.json(r, { status: r.ok ? 200 : r.error?.includes("не підключено") ? 400 : 502 });
}

export const GET = run;
export const POST = run;
