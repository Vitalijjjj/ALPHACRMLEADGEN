import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/accessServer";
import { runSiteSync } from "@/lib/siteServer";
import { logSiteStepSkipped, runGa4LeadSync } from "@/lib/ga4LeadsServer";
import { runGoogleAdsSync } from "@/lib/gadsFeedServer";
import { runSitePipeline } from "@/lib/siteSyncBudget";
import { budgetFrom } from "@/lib/timeBudget";

export const maxDuration = 60;

// GA4 → CRM. Vercel cron (GET with `Authorization: Bearer $CRON_SECRET`) once a day,
// or the owner's «Оновити» button (POST). All inside ONE budget counted from the start of the request (60 s − 8 s reserve):
// the main sync (≤ 40 s, never more than is left), then the per-minute «success_send_form» events of the last 3 days (Ga4LeadEvent)
// and the lead ↔ GA4 matching — each only with ≥ 15 s left, otherwise skipped («skipped: time budget» in Ga4LeadSyncLog; the next run
// catches up). Then the Google Ads sheets (and the spend → cashflow, when it is on), by the same ≥ 15 s rule — no separate cron.
// The answer depends only on the main sync: 200 when it succeeded, even if a later step was skipped.
async function allowed(req: NextRequest): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") === `Bearer ${secret}`) return true;
  const access = await getAccess();
  return !!access?.owner;
}

async function run(req: NextRequest) {
  const budget = budgetFrom(Date.now());
  if (!(await allowed(req))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { site: r, leadEvents, googleSheets } = await runSitePipeline({
    site: (ms, b) => runSiteSync(ms, b),
    leads: (b) => runGa4LeadSync(new Date(), { budget: b }),
    google: () => runGoogleAdsSync(),
    skipLog: (reason) => logSiteStepSkipped(reason),
  }, budget);
  return NextResponse.json({ ...r, leadEvents, googleSheets }, { status: r.ok ? 200 : r.error?.includes("не підключено") ? 400 : r.error?.includes("не має доступу") ? 409 : 502 });
}

export const GET = run;
export const POST = run;
