import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema } from "@/lib/db";
import { forbidden, requireAccess } from "@/lib/accessServer";
import { isDuplicatesEnabled } from "@/lib/duplicatesServer";
import { DUP_SETTING_KEY } from "@/lib/leadDuplicates";

// The «Автоматичні дублі» switch (Setting «leadDuplicates» = { enabled }). Read: anyone with settings access. Change: the owner only.
// Turning it on or off touches only this one Setting row; the duplicate tables are created lazily by the webhook once it is on.
export async function GET() {
  const gate = await requireAccess("settings");
  if ("error" in gate) return gate.error;
  return NextResponse.json({ enabled: await isDuplicatesEnabled() });
}

export async function PUT(req: NextRequest) {
  const gate = await requireAccess("settings");
  if ("error" in gate) return gate.error;
  if (!gate.access.owner) return forbidden("Перемикач змінює лише власник");
  const body = (await req.json().catch(() => null)) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return NextResponse.json({ error: "enabled: true | false" }, { status: 400 });
  const value = { enabled: body.enabled };
  try {
    await ensureSchema();
    await db.setting.upsert({ where: { key: DUP_SETTING_KEY }, create: { key: DUP_SETTING_KEY, value }, update: { value } });
    return NextResponse.json(value);
  } catch (e) {
    console.error("PUT /api/settings/lead-duplicates:", e);
    return NextResponse.json({ error: "DB error" }, { status: 500 });
  }
}
