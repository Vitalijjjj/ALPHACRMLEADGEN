import { NextRequest, NextResponse } from "next/server";
import { findLead, gate, isDry, reply } from "@/lib/botApiServer";
import { setMeeting } from "@/lib/leadOpsServer";

// PUT { at: ISO with offset | null, dryRun? } — create / move the meeting («Дата і час КП»); null cancels it
export async function PUT(req: NextRequest, { params }: { params: Promise<{ ref: string }> }) {
  const g = await gate(req); if (g) return g;
  const l = await findLead((await params).ref);
  if (!l) return NextResponse.json({ error: "Лід не знайдено" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (!("at" in b)) return NextResponse.json({ error: "Потрібно at (ISO з часовим поясом) або null" }, { status: 400 });
  if (typeof b.at === "string" && !/(Z|[+-]\d{2}:\d{2})$/.test(b.at)) return NextResponse.json({ error: "at — з часовим поясом, напр. 2026-12-19T15:00:00+01:00" }, { status: 400 });
  const dry = isDry(req, b);
  return reply(await setMeeting(l.id, typeof b.at === "string" ? new Date(b.at) : null, "bot", { dryRun: dry }), dry);
}
