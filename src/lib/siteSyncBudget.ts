// The daily GA4 → CRM run of /api/site/sync as steps inside ONE time budget (pure orchestration — the steps are injected).
// Deadline = the start of the request + 60 s − 8 s. The main site sync gets min(40 s, what is left); the GA4 lead-event sync and the
// lead ↔ GA4 matching get the budget and skip themselves with «skipped: time budget» (written to Ga4LeadSyncLog) when < 15 s is left.
import type { SiteSyncResult } from "@/lib/siteServer";
import { SITE_STEP_MAX_MS, type Budget } from "@/lib/timeBudget";

export interface SitePipelineIo {
  site(deadlineMs: number, budget: Budget): Promise<SiteSyncResult>;
  leads(budget: Budget): Promise<unknown>;
}

export async function runSitePipeline(io: SitePipelineIo, budget: Budget): Promise<{ site: SiteSyncResult; leadEvents: unknown }> {
  const site = await io.site(Math.max(0, Math.min(SITE_STEP_MAX_MS, budget.left())), budget);
  const leadEvents = await io.leads(budget).catch((e) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
  return { site, leadEvents };
}
