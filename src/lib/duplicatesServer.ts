// Lead duplicates — server part: the switch, the failure journal, the intake with duplicate recognition. Rules: src/lib/leadDuplicates.ts.
// Everything here is reached ONLY when the switch (Setting «leadDuplicates» = { enabled: true }) is on; with it off none of the new tables is touched.
import { db } from "@/lib/db";
import { ensureDuplicatesSchema } from "@/lib/duplicatesSchema";
import { DUP_SETTING_KEY, maskForLog, normalizeDupSettings } from "@/lib/leadDuplicates";

/** the switch; any problem reading it = off */
export async function isDuplicatesEnabled(): Promise<boolean> {
  try {
    const row = await db.setting.findUnique({ where: { key: DUP_SETTING_KEY } });
    return normalizeDupSettings(row?.value).enabled;
  } catch {
    return false;
  }
}

/** A failure of the duplicate logic: written to LeadDupLog (message masked — no phones / e-mails) and to the server log. Never throws. */
export async function logDupFailure(step: string, e: unknown): Promise<void> {
  const msg = maskForLog(e instanceof Error ? e.message : String(e));
  console.error(`lead duplicates [${step}]:`, msg);
  try {
    await ensureDuplicatesSchema();
    await db.$executeRaw`INSERT INTO "LeadDupLog" ("step", "error") VALUES (${step}, ${msg})`;
  } catch { /* the journal must never break the webhook */ }
}
