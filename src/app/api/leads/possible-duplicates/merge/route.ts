import { NextRequest, NextResponse } from "next/server";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { mergeLeads } from "@/lib/possibleDuplicatesServer";

export const maxDuration = 60;

// «Об'єднати»: { mainId, ids (уся група, як її показано), confirm: true }. Без confirm нічого не робить. Автозлиття немає.
export async function POST(req: NextRequest) {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  // хто не може змінювати ліди в жодній воронці — далі не йде
  if (!gate.settings.funnels.some((f) => canLead(gate.access, gate.settings, f.id, "edit"))) return forbidden("Немає права змінювати ліди");
  const b = (await req.json().catch(() => null)) as { mainId?: unknown; ids?: unknown; confirm?: unknown } | null;
  const ids = Array.isArray(b?.ids) ? [...new Set(b!.ids.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 64))] : [];
  if (b?.confirm !== true) return NextResponse.json({ error: "Потрібне підтвердження" }, { status: 400 });
  if (typeof b?.mainId !== "string" || ids.length < 2 || ids.length > 50) return NextResponse.json({ error: "Некоректна група" }, { status: 400 });
  const r = await mergeLeads(gate.access, gate.settings, b.mainId, ids);
  return "error" in r ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json(r);
}
