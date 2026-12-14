import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db, ensureSchema } from "@/lib/db";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { ensureDuplicatesSchema } from "@/lib/duplicatesSchema";
import { isDuplicatesEnabled } from "@/lib/duplicatesServer";
import { inquiriesOf } from "@/lib/duplicatesQueries";
import { REL_LABEL, isRelKind, relLabel } from "@/lib/leadRelations";

export const maxDuration = 30;

// The card of a lead: its inquiries (chronology) and its relations to other leads (kind, who is the main one). Switch off → { enabled: false }.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  if (!(await isDuplicatesEnabled())) return NextResponse.json({ enabled: false });
  try {
    await ensureSchema();
    await ensureDuplicatesSchema();
    const lead = await db.lead.findUnique({ where: { id }, select: { id: true, funnelId: true, createdAt: true, source: true, sourceDetail: true, comment: true, customFields: true } });
    if (!lead) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!canLead(gate.access, gate.settings, lead.funnelId, "view")) return forbidden("Немає доступу до цієї воронки");
    const rels = await db.leadRelation.findMany({ where: { OR: [{ leadId: id }, { mainId: id }] }, orderBy: { createdAt: "asc" } });
    const otherIds = [...new Set(rels.map((r) => (r.leadId === id ? r.mainId : r.leadId)))];
    const others = otherIds.length ? await db.lead.findMany({ where: { id: { in: otherIds } }, select: { id: true, number: true, funnelId: true } }) : [];
    const num = new Map(others.map((o) => [o.id, o]));
    const relations = rels.flatMap((r) => {
      const otherId = r.leadId === id ? r.mainId : r.leadId;
      const o = num.get(otherId);
      if (!o || !canLead(gate.access, gate.settings, o.funnelId, "view")) return [];
      // role: this lead is the related one («Дубль» of #N) or the main one (#N is its duplicate / next deal)
      return [{ otherId, number: o.number, kind: r.kind, by: r.by, role: r.leadId === id ? "related" : "main", label: isRelKind(r.kind) ? relLabel(r.kind, r.leadId === id ? "main" : "related") : r.kind }]; // label = what the OTHER lead is
    });
    return NextResponse.json({ enabled: true, inquiries: await inquiriesOf(lead), relations });
  } catch (e) {
    console.error("GET /api/leads/[id]/duplicates:", e);
    return NextResponse.json({ enabled: false });
  }
}

async function both(req: NextRequest, id: string) {
  const gate = await requireAccess();
  if ("error" in gate) return { error: gate.error };
  if (!(await isDuplicatesEnabled())) return { error: NextResponse.json({ error: "Дублі вимкнені" }, { status: 409 }) };
  await ensureSchema();
  await ensureDuplicatesSchema();
  const b = (await req.json().catch(() => ({}))) as { targetId?: string; kind?: string };
  if (!b.targetId || b.targetId === id) return { error: NextResponse.json({ error: "Вибери іншу угоду" }, { status: 400 }) };
  const [a, t] = await Promise.all([
    db.lead.findUnique({ where: { id }, select: { id: true, funnelId: true, number: true, links: true } }),
    db.lead.findUnique({ where: { id: b.targetId }, select: { id: true, funnelId: true, number: true, links: true } }),
  ]);
  if (!a || !t) return { error: NextResponse.json({ error: "Угоду не знайдено" }, { status: 404 }) };
  if (!canLead(gate.access, gate.settings, a.funnelId, "edit") || !canLead(gate.access, gate.settings, t.funnelId, "view")) return { error: forbidden() };
  return { a, t, kind: b.kind };
}

// «Тип зв'язку» / «Дубль»: this lead is related to the main lead `targetId` with a kind. Also keeps the plain link (both sides) so the
// «Пов'язані угоди» block shows it. Setting it again changes the kind.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await both(req, id);
  if ("error" in r) return r.error;
  if (!isRelKind(r.kind)) return NextResponse.json({ error: "Невідомий тип зв'язку" }, { status: 400 });
  const { a, t, kind } = r;
  await db.$transaction([
    // one relation per pair, whichever side it was created from
    db.$executeRaw`DELETE FROM "LeadRelation" WHERE ("leadId" = ${a.id} AND "mainId" = ${t.id}) OR ("leadId" = ${t.id} AND "mainId" = ${a.id})`,
    db.$executeRaw`INSERT INTO "LeadRelation" ("id", "leadId", "mainId", "kind", "by") VALUES (${randomUUID()}, ${a.id}, ${t.id}, ${kind}, 'manual')`,
    db.lead.update({ where: { id: a.id }, data: { links: [...new Set([...a.links, t.id])] } }),
    db.lead.update({ where: { id: t.id }, data: { links: [...new Set([...t.links, a.id])] } }),
    db.activity.create({ data: { leadId: a.id, type: "NOTE", content: `${REL_LABEL[kind]}: угода #${t.number}${kind === "duplicate" ? " — основна" : ""}` } }),
  ]);
  return NextResponse.json({ ok: true });
}

// Remove the kind / the «Дубль» mark (the plain link stays — «Відв'язати» in the links block removes that).
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await both(req, id);
  if ("error" in r) return r.error;
  const { a, t } = r;
  await db.$executeRaw`DELETE FROM "LeadRelation" WHERE ("leadId" = ${a.id} AND "mainId" = ${t.id}) OR ("leadId" = ${t.id} AND "mainId" = ${a.id})`;
  return NextResponse.json({ ok: true });
}
