import { NextRequest, NextResponse } from "next/server";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { db, ensureSchema } from "@/lib/db";
import { setManualChannel } from "@/lib/leadChannelServer";

// «Звідки лід» set by a manager: { channel, campaignType? }; channel "" → automatic again. A manual choice is never recomputed.
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  const { access, settings } = gate;
  const { id } = await params;
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id }, select: { funnelId: true } });
  if (!lead) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!canLead(access, settings, lead.funnelId, "edit")) return forbidden("Немає права редагувати угоди цієї воронки");
  const b = await req.json().catch(() => ({}));
  const ok = await setManualChannel(id, typeof b.channel === "string" ? b.channel : "", typeof b.campaignType === "string" ? b.campaignType : undefined, access.userId);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Невідомий канал" }, { status: 400 });
}
