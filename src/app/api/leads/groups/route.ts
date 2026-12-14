import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema } from "@/lib/db";
import { requireAccess, visibleLeadsWhere } from "@/lib/accessServer";
import { funnelWhere } from "@/lib/crmSettingsServer";
import { ensureDuplicatesSchema } from "@/lib/duplicatesSchema";
import { isDuplicatesEnabled } from "@/lib/duplicatesServer";
import { allEdges, expandIds, inquiryMeta } from "@/lib/duplicatesQueries";

export const maxDuration = 30;

// Groups for the leads list. Body: { ids: string[] (the leads of the list), funnel?: string }.
// Switch off → { enabled: false } and nothing else is read. On → the relation edges of those leads, the last / count of repeat
// inquiries per lead, and `extra`: the members of their groups that are NOT in the list (they did not pass the filter / search, but a group is shown whole).
export async function POST(req: NextRequest) {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  if (!(await isDuplicatesEnabled())) return NextResponse.json({ enabled: false });
  const body = (await req.json().catch(() => null)) as { ids?: unknown; funnel?: unknown } | null;
  const ids = Array.isArray(body?.ids) ? body!.ids.filter((x): x is string => typeof x === "string").slice(0, 20_000) : [];
  const funnel = typeof body?.funnel === "string" && body.funnel ? body.funnel : null;
  try {
    await ensureSchema();
    await ensureDuplicatesSchema();
    const edgesAll = await allEdges();
    const members = expandIds(ids, edgesAll);
    const have = new Set(ids);
    const missing = [...members].filter((id) => !have.has(id));
    const visible = visibleLeadsWhere(gate.access, gate.settings);
    const extra = missing.length
      ? await db.lead.findMany({
          where: { AND: [{ id: { in: missing } }, ...(funnel ? [funnelWhere(gate.settings, funnel)] : []), ...(visible ? [visible] : [])] },
          include: { _count: { select: { tasks: true, deals: true } } },
        })
      : [];
    const shown = new Set([...ids, ...extra.map((l) => l.id)]);
    const edges = edgesAll.filter((e) => shown.has(e.leadId) && shown.has(e.mainId));
    const meta = await inquiryMeta([...shown]);
    return NextResponse.json({ enabled: true, edges, meta, extra });
  } catch (e) {
    console.error("POST /api/leads/groups:", e);
    return NextResponse.json({ enabled: false, error: "groups unavailable" }); // the list simply stays plain
  }
}
