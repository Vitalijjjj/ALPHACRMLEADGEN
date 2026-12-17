import { NextRequest, NextResponse } from "next/server";
import { findLead, gate, isDry, reply } from "@/lib/botApiServer";
import { createTask } from "@/lib/leadOpsServer";

// POST { title, deadline? (ISO with offset), description?, dryRun? }
export async function POST(req: NextRequest, { params }: { params: Promise<{ ref: string }> }) {
  const g = await gate(req); if (g) return g;
  const l = await findLead((await params).ref);
  if (!l) return NextResponse.json({ error: "Лід не знайдено" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const dry = isDry(req, b);
  const deadline = typeof b.deadline === "string" && b.deadline ? new Date(b.deadline) : null;
  return reply(await createTask(l.id, { title: String(b.title ?? ""), deadline, description: typeof b.description === "string" ? b.description : null }, "bot", { dryRun: dry }), dry);
}
