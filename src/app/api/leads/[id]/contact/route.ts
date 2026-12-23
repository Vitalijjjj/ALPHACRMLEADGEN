import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { logContactClick } from "@/lib/contactServer";

// POST { channel, template? } — a click on a contact button of the card (see contactServer.ts). Nothing is sent anywhere.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  const { id } = await params;
  const r = await logContactClick(gate.access, gate.settings, id, (await req.json().catch(() => ({}))) as Record<string, unknown>);
  return NextResponse.json("error" in r ? { error: r.error } : { ok: true, label: r.label }, { status: r.status });
}
