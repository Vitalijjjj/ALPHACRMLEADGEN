import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema } from "@/lib/db";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { createCall, listCalls, workerState } from "@/lib/voiceServer";

async function gateLead(id: string, action: "view" | "edit") {
  const gate = await requireAccess();
  if ("error" in gate) return { error: gate.error } as const;
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id }, select: { id: true, funnelId: true } });
  if (!lead) return { error: NextResponse.json({ error: "Угоду не знайдено" }, { status: 404 }) } as const;
  if (!canLead(gate.access, gate.settings, lead.funnelId, action)) return { error: forbidden() } as const;
  return { access: gate.access } as const;
}

// GET — «Розмови» of the lead + whether the Mac worker is alive.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await gateLead(id, "view");
  if ("error" in g) return g.error;
  const [calls, worker] = await Promise.all([listCalls(id), workerState()]);
  return NextResponse.json({ calls, worker });
}

// POST { source: record | upload, fileName?, durationSec? } — a new call; the answer says where the browser hands the audio (the Mac worker).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await gateLead(id, "edit");
  if ("error" in g) return g.error;
  const b = (await req.json().catch(() => ({}))) as { source?: string; fileName?: string; durationSec?: number };
  const r = await createCall(id, { source: b.source === "record" ? "record" : "upload", fileName: b.fileName ?? null, durationSec: Number(b.durationSec) || null, userId: g.access.userId });
  if ("error" in r) return NextResponse.json({ error: r.error }, { status: 400 });
  return NextResponse.json(r);
}
