import { NextRequest, NextResponse } from "next/server";
import { canPage } from "@/lib/access";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { db, ensureSchema } from "@/lib/db";
import { readAudit } from "@/lib/auditLogServer";
import type { AuditEntity } from "@/lib/auditLog";

// «Журнал змін»: ?leadId= — the log of one project (the deal, its payments, its schedule; anyone who may see the deal);
// otherwise the finance log (?entity=tx, ?entityId= one operation) — finance users only.
export async function GET(req: NextRequest) {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  await ensureSchema();
  const sp = req.nextUrl.searchParams;
  const leadId = sp.get("leadId") || undefined;
  if (leadId) {
    const lead = await db.lead.findUnique({ where: { id: leadId }, select: { funnelId: true } });
    if (!lead) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!canLead(gate.access, gate.settings, lead.funnelId, "view")) return forbidden();
  } else if (!canPage(gate.access, "pnl")) return forbidden("Немає доступу до фінансів");
  const entity = (["tx", "lead", "stages"] as const).find((e) => e === sp.get("entity")) as AuditEntity | undefined;
  const before = sp.get("before") ? new Date(sp.get("before")!) : undefined;
  const list = await readAudit({ leadId, entityId: sp.get("entityId") || undefined, entity, limit: Number(sp.get("limit")) || 200, before: before && !Number.isNaN(before.getTime()) ? before : undefined });
  return NextResponse.json(list);
}
