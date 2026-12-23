import { NextRequest, NextResponse } from "next/server";
import { forbidden, requireAccess } from "@/lib/accessServer";
import { readSetting, writeSetting } from "@/lib/settingJsonServer";
import { KP_SETTING_KEY, normalizeKp } from "@/lib/kp";

// КП settings (Setting «kp»): the stage that publishes, the lifetime, the contacts on the last slide. Owner only.
export async function GET() {
  const g = await requireAccess("settings");
  if ("error" in g) return g.error;
  return NextResponse.json(await readSetting(KP_SETTING_KEY, normalizeKp));
}
export async function PUT(req: NextRequest) {
  const g = await requireAccess("settings");
  if ("error" in g) return g.error;
  if (!g.access.owner) return forbidden("КП налаштовує лише власник");
  return NextResponse.json(await writeSetting(KP_SETTING_KEY, normalizeKp(await req.json().catch(() => null))));
}
