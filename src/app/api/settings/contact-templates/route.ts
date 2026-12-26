import { NextRequest, NextResponse } from "next/server";
import { forbidden, requireAccess } from "@/lib/accessServer";
import { readSetting, writeSetting } from "@/lib/settingJsonServer";
import { normalizeContactTemplates } from "@/lib/contactLinks";

// First-message templates of the lead card (Setting «contactTemplates»). Read: any CRM user (the card needs them). Change: the owner.
const KEY = "contactTemplates";
export async function GET() {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  return NextResponse.json(await readSetting(KEY, normalizeContactTemplates));
}
export async function PUT(req: NextRequest) {
  const gate = await requireAccess("settings");
  if ("error" in gate) return gate.error;
  if (!gate.access.owner) return forbidden("Шаблони змінює лише власник");
  const body = await req.json().catch(() => null);
  if (!body || !Array.isArray(body.items)) return NextResponse.json({ error: "items: []" }, { status: 400 });
  return NextResponse.json(await writeSetting(KEY, normalizeContactTemplates(body)));
}
