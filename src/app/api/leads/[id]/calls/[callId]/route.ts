import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema } from "@/lib/db";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { failUpload, getCall, retryCall } from "@/lib/voiceServer";

// POST { action: "retry" } — «Повторити» a failed call; { action: "uploadFailed", error } — the browser could not hand the audio over.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; callId: string }> }) {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  const { id, callId } = await params;
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id }, select: { funnelId: true } });
  const call = await getCall(callId);
  if (!lead || !call || call.leadId !== id) return NextResponse.json({ error: "Розмову не знайдено" }, { status: 404 });
  if (!canLead(gate.access, gate.settings, lead.funnelId, "edit")) return forbidden();
  const b = (await req.json().catch(() => ({}))) as { action?: string; error?: string };
  if (b.action === "retry") return (await retryCall(callId)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Повторити можна лише розмову з помилкою" }, { status: 409 });
  if (b.action === "uploadFailed") { await failUpload(callId, String(b.error ?? "Не вдалося передати аудіо на Mac")); return NextResponse.json({ ok: true }); }
  return NextResponse.json({ error: "action: retry | uploadFailed" }, { status: 400 });
}
