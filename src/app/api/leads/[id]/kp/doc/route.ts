import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema } from "@/lib/db";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { editKp, kpEditor } from "@/lib/kpServer";
import type { DeckOp } from "@/lib/kpDeck";

async function gate(id: string, action: "view" | "edit") {
  const g = await requireAccess();
  if ("error" in g) return { error: g.error } as const;
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id }, select: { funnelId: true } });
  if (!lead) return { error: NextResponse.json({ error: "Угоду не знайдено" }, { status: 404 }) } as const;
  if (!canLead(g.access, g.settings, lead.funnelId, action)) return { error: forbidden() } as const;
  return { ok: true } as const;
}

// GET — the КП editor: slides (also empty / switched off), «є новіша AI-версія», theme. Works without KP_PUBLISH_ENABLED.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await gate(id, "view");
  if ("error" in g) return g.error;
  return NextResponse.json(await kpEditor(id));
}

// POST { op: set | toggle | move | dup | remove | reset | acceptAi | keepMine | addItem | delItem | theme, … } — one edit.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await gate(id, "edit");
  if ("error" in g) return g.error;
  const b = (await req.json().catch(() => null)) as DeckOp | null;
  const OPS = ["set", "toggle", "move", "dup", "remove", "reset", "acceptAi", "keepMine", "addItem", "delItem", "theme"];
  if (!b || typeof b !== "object" || !OPS.includes(String((b as { op?: string }).op))) return NextResponse.json({ error: `op: ${OPS.join(" | ")}` }, { status: 400 });
  if ("dir" in b && b.dir !== 1 && b.dir !== -1) return NextResponse.json({ error: "dir: 1 | -1" }, { status: 400 });
  const r = await editKp(id, b);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(await kpEditor(id));
}
