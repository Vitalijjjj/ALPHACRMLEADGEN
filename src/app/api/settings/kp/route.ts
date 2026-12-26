import { NextRequest, NextResponse } from "next/server";
import { forbidden, requireAccess } from "@/lib/accessServer";
import { readSetting, writeSetting } from "@/lib/settingJsonServer";
import { KP_SETTING_KEY, normalizeKp } from "@/lib/kp";
import { kpReviewPool } from "@/lib/kpDeck";

// КП settings (Setting «kp»): the stage that publishes, the lifetime, the contacts on the last slide. Owner only.
// GET ?pool=1 — the reviews fit for a КП (5★ / messenger, no prices, «шаблон», competitors or remarks; shortened at a sentence end)
export async function GET(req: NextRequest) {
  const g = await requireAccess("settings");
  if ("error" in g) return g.error;
  if (req.nextUrl.searchParams.get("pool") === "1") return NextResponse.json({ reviews: kpReviewPool() });
  return NextResponse.json(await readSetting(KP_SETTING_KEY, normalizeKp));
}
export async function PUT(req: NextRequest) {
  const g = await requireAccess("settings");
  if ("error" in g) return g.error;
  if (!g.access.owner) return forbidden("КП налаштовує лише власник");
  return NextResponse.json(await writeSetting(KP_SETTING_KEY, normalizeKp(await req.json().catch(() => null))));
}
