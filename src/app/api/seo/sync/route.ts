import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/accessServer";
import { runSync } from "@/lib/seoServer";

export const maxDuration = 60;

// Search Console → CRM. Vercel cron (GET with `Authorization: Bearer $CRON_SECRET`) once a day,
// or the owner's «Оновити / Завантажити історію» button (POST). Each run: the last days + ~60 days of history.
async function allowed(req: NextRequest): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") === `Bearer ${secret}`) return true;
  const access = await getAccess();
  return !!access?.owner;
}

async function run(req: NextRequest) {
  if (!(await allowed(req))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const r = await runSync();
  return NextResponse.json(r, { status: r.ok ? 200 : r.error?.includes("не підключено") ? 400 : r.error?.includes("не має доступу") ? 409 : 502 });
}

export const GET = run;
export const POST = run;
