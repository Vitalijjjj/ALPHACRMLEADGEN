import { NextRequest, NextResponse } from "next/server";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { undoMerge } from "@/lib/possibleDuplicatesServer";

export const maxDuration = 60;

// «Скасувати об'єднання»: { id } — запис архіву (30 днів). Ліди повертаються з тими самими номерами, перенесені записи — до них.
export async function POST(req: NextRequest) {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  if (!gate.settings.funnels.some((f) => canLead(gate.access, gate.settings, f.id, "edit"))) return forbidden("Немає права змінювати ліди");
  const b = (await req.json().catch(() => null)) as { id?: unknown } | null;
  if (typeof b?.id !== "string" || !b.id || b.id.length > 64) return NextResponse.json({ error: "Некоректний запит" }, { status: 400 });
  const r = await undoMerge(gate.access, gate.settings, b.id);
  return "error" in r ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json(r);
}
