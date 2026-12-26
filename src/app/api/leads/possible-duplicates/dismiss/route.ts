import { NextRequest, NextResponse } from "next/server";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { dismissGroup } from "@/lib/possibleDuplicatesServer";

// «Це різні люди»: { ids } — група більше не показується, доки до неї не додасться новий лід. Ліди не змінюються.
export async function POST(req: NextRequest) {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  // хто не може змінювати ліди в жодній воронці — далі не йде
  if (!gate.settings.funnels.some((f) => canLead(gate.access, gate.settings, f.id, "edit"))) return forbidden("Немає права змінювати ліди");
  const b = (await req.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = Array.isArray(b?.ids) ? [...new Set(b!.ids.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 64))] : [];
  if (ids.length < 2 || ids.length > 50) return NextResponse.json({ error: "Некоректна група" }, { status: 400 });
  const r = await dismissGroup(gate.access, gate.settings, ids);
  return "error" in r ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json(r);
}
