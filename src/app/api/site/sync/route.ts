import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/accessServer";
import { runSiteSync } from "@/lib/siteServer";
import { runGa4LeadSync } from "@/lib/ga4LeadsServer";

export const maxDuration = 60;

// GA4 → CRM. Vercel cron (GET with `Authorization: Bearer $CRON_SECRET`) once a day,
// or the owner's «Оновити» button (POST). Each run: the last 3 days + older history by months (≤ ~40 s),
// then the per-minute «success_send_form» events of the last 3 days (Ga4LeadEvent).
async function allowed(req: NextRequest): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") === `Bearer ${secret}`) return true;
  const access = await getAccess();
  return !!access?.owner;
}

async function run(req: NextRequest) {
  if (!(await allowed(req))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const r = await runSiteSync(40_000);
  const leadEvents = await runGa4LeadSync().catch((e) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  return NextResponse.json({ ...r, leadEvents }, { status: r.ok ? 200 : r.error?.includes("не підключено") ? 400 : r.error?.includes("не має доступу") ? 409 : 502 });
}

export const GET = run;
export const POST = run;
