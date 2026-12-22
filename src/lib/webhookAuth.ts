// Auth of the public lead webhook /api/leads/intake: the given key must equal ONE of the configured secrets
// (LEAD_WEBHOOK_SECRET — the site, LEAD_WEBHOOK_SECRET_META — the local Meta leads poller). Constant-time compare, empty never matches.
import { timingSafeEqual } from "crypto";

export const WEBHOOK_SECRET_VARS = ["LEAD_WEBHOOK_SECRET", "LEAD_WEBHOOK_SECRET_META"] as const;

export function webhookKeyOk(got: string, secrets: (string | undefined)[]): boolean {
  const a = Buffer.from(got);
  let ok = false;
  for (const raw of secrets) {
    const s = raw?.trim();
    if (!s) continue;
    const b = Buffer.from(s);
    if (a.length === b.length && timingSafeEqual(a, b)) ok = true; // no early exit: every secret is compared
  }
  return ok;
}

export const webhookSecrets = (env: Record<string, string | undefined> = process.env) => WEBHOOK_SECRET_VARS.map((k) => env[k]);
