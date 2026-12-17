import { NextRequest, NextResponse } from "next/server";
import { findLead, gate, isDry, leadCard, reply } from "@/lib/botApiServer";
import { getCrmSettings } from "@/lib/crmSettingsServer";
import { updateFields } from "@/lib/leadOpsServer";

type P = { params: Promise<{ ref: string }> };

// GET /api/bot-api/v1/leads/:ref (#123 | 123 | id) — the card: fields, stage, last comments, open tasks, meeting
export async function GET(req: NextRequest, { params }: P) {
  const g = await gate(req); if (g) return g;
  const l = await findLead((await params).ref);
  if (!l) return NextResponse.json({ error: "Лід не знайдено" }, { status: 404 });
  return NextResponse.json(await leadCard(l.id, await getCrmSettings()));
}

// PATCH { fields: { name?, phone?, … }, dryRun? } — card fields (whitelist in leadOpsServer.BOT_FIELDS)
export async function PATCH(req: NextRequest, { params }: P) {
  const g = await gate(req); if (g) return g;
  const l = await findLead((await params).ref);
  if (!l) return NextResponse.json({ error: "Лід не знайдено" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (!b.fields || typeof b.fields !== "object") return NextResponse.json({ error: "Потрібно fields: { … }" }, { status: 400 });
  const dry = isDry(req, b);
  return reply(await updateFields(l.id, b.fields as Record<string, unknown>, "bot", { dryRun: dry }), dry);
}
