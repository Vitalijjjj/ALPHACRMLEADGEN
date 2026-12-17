import { NextRequest, NextResponse } from "next/server";
import { findLead, gate, isDry, reply } from "@/lib/botApiServer";
import { addComment } from "@/lib/leadOpsServer";

// POST { text, dryRun? } — a comment in the lead feed (LeadAction «comment» by «bot»)
export async function POST(req: NextRequest, { params }: { params: Promise<{ ref: string }> }) {
  const g = await gate(req); if (g) return g;
  const l = await findLead((await params).ref);
  if (!l) return NextResponse.json({ error: "Лід не знайдено" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const dry = isDry(req, b);
  return reply(await addComment(l.id, String(b.text ?? ""), "bot", { dryRun: dry }), dry);
}
