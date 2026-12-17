import { NextRequest, NextResponse } from "next/server";
import { findLead, gate, isDry, reply } from "@/lib/botApiServer";
import { changeStage } from "@/lib/leadOpsServer";

// POST { status: "<stage id>", closeReason?, dryRun? } — the same logic as the CRM: stage history, stage auto tasks, LeadAction
export async function POST(req: NextRequest, { params }: { params: Promise<{ ref: string }> }) {
  const g = await gate(req); if (g) return g;
  const l = await findLead((await params).ref);
  if (!l) return NextResponse.json({ error: "Лід не знайдено" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (typeof b.status !== "string" || !b.status) return NextResponse.json({ error: "Потрібно status (id стадії, див. stages у картці)" }, { status: 400 });
  const dry = isDry(req, b);
  return reply(await changeStage(l.id, b.status, "bot", { dryRun: dry, closeReason: typeof b.closeReason === "string" ? b.closeReason : undefined }), dry);
}
