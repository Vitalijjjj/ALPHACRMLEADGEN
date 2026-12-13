// Time budget of a Vercel function (pure, no DB / network). /api/site/sync must finish inside maxDuration (60 s):
// the deadline is counted from the START of the request, minus a reserve; every step gets what is left, never more.
export const FUNCTION_LIMIT_MS = 60_000;
export const RESERVE_MS = 8_000;
export const SITE_STEP_MAX_MS = 40_000;   // the main GA4 → site sync, as before — but never more than is left
export const MIN_STEP_MS = 15_000;        // GA4 lead events / lead ↔ GA4 matching start only with at least this much left
export const MIN_RETRY_MS = 10_000;       // a retry (fewer dimensions, 429 / 5xx) or the next page starts only with at least this much left
export const REQUEST_MARGIN_MS = 5_000;   // one GA4 request may take at most (left − this)
export const MIN_LEAD_ROW_MS = 5_000;     // the matching stops between leads when less than this is left
export const GA4_REQUEST_MAX_MS = 30_000;
/** the reason written to the journal (Ga4LeadSyncLog.error) for a step that did not run */
export const SKIPPED = "skipped: time budget";

export interface Budget { left(): number }

/** deadline = start + 60 s − 8 s. `now` is injectable (tests use a fake clock) */
export const budgetFrom = (startedAt: number, now: () => number = Date.now, total = FUNCTION_LIMIT_MS - RESERVE_MS): Budget => ({ left: () => startedAt + total - now() });

/** timeout of one request: 30 s at most, and never beyond (left − 5 s) */
export const requestTimeoutMs = (b?: Budget, max = GA4_REQUEST_MAX_MS): number => (b ? Math.min(max, b.left() - REQUEST_MARGIN_MS) : max);

/** thrown when there is no time left to start something; carries the journal reason */
export class TimeBudgetError extends Error {
  constructor(what: string) { super(`${SKIPPED} (${what})`); }
}
export const isBudgetError = (e: unknown): e is TimeBudgetError => e instanceof TimeBudgetError;

/**
 * Runs `write` over `items` in chunks; before each chunk checks the budget and stops when less than `minLeft` ms is left.
 * What was done stays done, the rest is returned as `pending` (the next run picks it up).
 */
export async function eachChunkWithinBudget<T>(items: T[], size: number, budget: Budget | undefined, minLeft: number, write: (chunk: T[]) => Promise<void>): Promise<{ done: number; pending: number }> {
  let done = 0;
  for (let i = 0; i < items.length; i += size) {
    if (budget && budget.left() < minLeft) break;
    const chunk = items.slice(i, i + size);
    await write(chunk);
    done += chunk.length;
  }
  return { done, pending: items.length - done };
}
