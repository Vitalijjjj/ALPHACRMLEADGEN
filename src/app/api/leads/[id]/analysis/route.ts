import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema } from "@/lib/db";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { listAnalyses } from "@/lib/callAnalysisServer";

// GET — «Пропозиції AI» of the lead (one per analysed call, with the owner's decisions).
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  const { id } = await params;
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id }, select: { funnelId: true } });
  if (!lead) return NextResponse.json({ error: "Угоду не знайдено" }, { status: 404 });
  if (!canLead(gate.access, gate.settings, lead.funnelId, "view")) return forbidden();
  return NextResponse.json({ analyses: await listAnalyses(id) });
}
