import { NextRequest, NextResponse } from "next/server";
import { gate, queueAndPlan } from "@/lib/botApiServer";

// GET — today's call queue (the owner bot's order)
export async function GET(req: NextRequest) {
  const g = await gate(req); if (g) return g;
  const p = await queueAndPlan();
  return NextResponse.json({ timeZone: p.timeZone, day: p.day, queue: p.queue });
}
