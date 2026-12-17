import { NextRequest, NextResponse } from "next/server";
import { gate, queueAndPlan } from "@/lib/botApiServer";

// GET — the morning plan: meetings, tasks, the call queue, stale «Передоплата отримана»
export async function GET(req: NextRequest) {
  const g = await gate(req); if (g) return g;
  return NextResponse.json(await queueAndPlan());
}
