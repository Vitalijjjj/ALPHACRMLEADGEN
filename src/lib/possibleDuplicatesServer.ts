// «Можливі дублі» — сервер: групи, «Це різні люди» (лінива таблиця LeadDupDismiss, лише CREATE … IF NOT EXISTS),
// «Об'єднати» — одна транзакція: усе, що належить іншим лідам, переходить до основного, інші ліди видаляються, запис у журнал змін.
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { Access } from "@/lib/access";
import type { CrmSettings } from "@/lib/crmSettings";
import { canLead, visibleLeadsWhere } from "@/lib/accessServer";
import { writeAudit } from "@/lib/auditLogServer";
import { LEAD_FIELD_LABELS } from "@/lib/auditLog";
import { findGroups, groupKey, isDismissed, mergedFields, suggestMain, type GroupView, type MergeLead } from "@/lib/possibleDuplicates";
export type { GroupView };

let ready: Promise<unknown> | null = null;
export function ensureDupDismissSchema() {
  ready ??= db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "LeadDupDismiss" (
    "key" TEXT PRIMARY KEY, "ids" TEXT[] NOT NULL, "actor" TEXT NOT NULL, "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`).catch((e) => { ready = null; throw e; });
  return ready;
}

const LIST_SELECT = { id: true, number: true, name: true, phone: true, telegram: true, email: true, status: true, funnelId: true, createdAt: true, closedAt: true } as const;

async function exists(table: string): Promise<boolean> {
  const r = await db.$queryRaw<{ t: string | null }[]>`SELECT to_regclass(${`"${table}"`})::text AS t`;
  return !!r[0]?.t;
}


/** групи серед лідів, яких бачить користувач; відхилені («Це різні люди») не показуються */
export async function listGroups(access: Access, settings: CrmSettings): Promise<GroupView[]> {
  await ensureDupDismissSchema();
  const where = visibleLeadsWhere(access, settings) ?? {};
  const leads = await db.lead.findMany({ where: { AND: [where, { OR: [{ phone: { not: null } }, { telegram: { not: null } }] }] }, select: LIST_SELECT });
  const dismissed = (await db.$queryRaw<{ ids: string[] }[]>`SELECT "ids" FROM "LeadDupDismiss"`).map((r) => r.ids);
  const groups = findGroups(leads).filter((g) => !isDismissed(g.ids, dismissed));
  const ids = groups.flatMap((g) => g.ids);
  if (!ids.length) return [];
  const count = async (sql: Prisma.Sql) => new Map((await db.$queryRaw<{ id: string; n: bigint }[]>(sql)).map((r) => [r.id, Number(r.n)]));
  const [pay, msg, calls] = await Promise.all([
    count(Prisma.sql`SELECT "leadId" AS id, count(*) AS n FROM "Transaction" WHERE "leadId" IN (${Prisma.join(ids)}) GROUP BY 1`),
    exists("ChatMessage").then((e) => (e ? count(Prisma.sql`SELECT "dealId" AS id, count(*) AS n FROM "ChatMessage" WHERE "dealId" IN (${Prisma.join(ids)}) GROUP BY 1`) : new Map<string, number>())),
    exists("LeadCall").then((e) => (e ? count(Prisma.sql`SELECT "leadId" AS id, count(*) AS n FROM "LeadCall" WHERE "leadId" IN (${Prisma.join(ids)}) GROUP BY 1`) : new Map<string, number>())),
  ]);
  const byId = new Map(leads.map((l) => [l.id, l]));
  return groups.map((g) => {
    const rows = g.ids.map((id) => {
      const l = byId.get(id)!;
      return { id, number: l.number, name: l.name, phone: l.phone, telegram: l.telegram, email: l.email, status: l.status, funnelId: l.funnelId, createdAt: l.createdAt.toISOString(), closed: !!l.closedAt,
        payments: pay.get(id) ?? 0, messages: msg.get(id) ?? 0, calls: calls.get(id) ?? 0, canMerge: canLead(access, settings, l.funnelId, "edit") && canLead(access, settings, l.funnelId, "delete") };
    }).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { key: g.key, by: g.by, suggested: suggestMain(rows), leads: rows };
  }).sort((a, b) => b.leads.at(-1)!.createdAt.localeCompare(a.leads.at(-1)!.createdAt));
}

/** чи це справді нинішня група (захист від застарілої сторінки: склад міг змінитися) */
async function currentGroup(access: Access, settings: CrmSettings, ids: string[]): Promise<boolean> {
  const where = visibleLeadsWhere(access, settings) ?? {};
  const leads = await db.lead.findMany({ where: { AND: [where, { OR: [{ phone: { not: null } }, { telegram: { not: null } }] }] }, select: { id: true, phone: true, telegram: true } });
  const key = groupKey(ids);
  return findGroups(leads).some((g) => g.ids.every((id) => ids.includes(id)) && ids.every((id) => g.ids.includes(id)) && g.key === key);
}

export async function dismissGroup(access: Access, settings: CrmSettings, ids: string[]): Promise<{ ok: true } | { error: string; status: number }> {
  await ensureDupDismissSchema();
  const leads = await db.lead.findMany({ where: { id: { in: ids } }, select: { id: true, funnelId: true } });
  if (leads.length !== ids.length) return { error: "Деяких лідів уже немає — оновіть сторінку", status: 409 };
  if (leads.some((l) => !canLead(access, settings, l.funnelId, "edit"))) return { error: "Немає права змінювати ці ліди", status: 403 };
  const key = groupKey(ids);
  await db.$executeRaw`INSERT INTO "LeadDupDismiss" ("key","ids","actor") VALUES (${key}, ${[...ids].sort()}, ${access.name || "Невідомо"}) ON CONFLICT ("key") DO NOTHING`;
  return { ok: true };
}

// таблиці, де рядок належить ліду і просто переходить до основного (null — колонка лід-посилання)
const MOVE: { table: string; col: string; lazy?: boolean }[] = [
  { table: "Activity", col: "leadId" }, { table: "Deal", col: "leadId" }, { table: "Task", col: "leadId" }, { table: "Transaction", col: "leadId" },
  { table: "PaymentStage", col: "leadId" }, { table: "Project", col: "leadId" },
  { table: "LeadCall", col: "leadId", lazy: true }, { table: "CallAnalysis", col: "leadId", lazy: true }, { table: "KpEvent", col: "leadId", lazy: true },
  { table: "LeadAction", col: "leadId", lazy: true }, { table: "LeadInquiry", col: "leadId", lazy: true }, { table: "AuditLog", col: "leadId", lazy: true },
  { table: "ChatMessage", col: "dealId", lazy: true },
];
// таблиці «один рядок на лід»: рядок іншого переходить, лише якщо в основного такого ще немає (інакше лишається основного)
const ONE: string[] = ["KpPage", "KpDoc", "LeadAttribution", "LeadChannel", "BotQueueSkip"];

export type MergeResult = { ok: true; mainId: string; removed: number; moved: Record<string, number>; kept: string[] } | { error: string; status: number };

export async function mergeLeads(access: Access, settings: CrmSettings, mainId: string, ids: string[]): Promise<MergeResult> {
  const others = ids.filter((id) => id !== mainId);
  if (!ids.includes(mainId) || !others.length) return { error: "Оберіть основний лід із групи", status: 400 };
  const leads = await db.lead.findMany({ where: { id: { in: ids } } });
  if (leads.length !== ids.length) return { error: "Деяких лідів уже немає — оновіть сторінку", status: 409 };
  const main = leads.find((l) => l.id === mainId)!;
  const rest = others.map((id) => leads.find((l) => l.id === id)!);
  if (!canLead(access, settings, main.funnelId, "edit")) return { error: "Немає права змінювати основний лід", status: 403 };
  if (rest.some((l) => !canLead(access, settings, l.funnelId, "delete"))) return { error: "Немає права видаляти ліди, які зливаються", status: 403 };
  if (!(await currentGroup(access, settings, ids))) return { error: "Склад групи змінився — оновіть сторінку", status: 409 };

  const tables = Object.fromEntries(await Promise.all([...MOVE.filter((m) => m.lazy).map((m) => m.table), ...ONE, "AdsExport", "LeadRelation"].map(async (t) => [t, await exists(t)] as const)));
  const { data, changes } = mergedFields(main as unknown as MergeLead, rest as unknown as MergeLead[]);
  const moved: Record<string, number> = {};
  const kept: string[] = [];
  const O = Prisma.join(others);
  await db.$transaction(async (tx) => {
    for (const m of MOVE) {
      if (m.lazy && !tables[m.table]) continue;
      const n = await tx.$executeRaw(Prisma.sql`UPDATE ${Prisma.raw(`"${m.table}"`)} SET ${Prisma.raw(`"${m.col}"`)} = ${mainId} WHERE ${Prisma.raw(`"${m.col}"`)} IN (${O})`);
      if (n) moved[m.table] = n;
    }
    for (const t of ONE) {
      if (!tables[t]) continue;
      for (const o of others) {
        const n = await tx.$executeRaw(Prisma.sql`UPDATE ${Prisma.raw(`"${t}"`)} SET "leadId" = ${mainId} WHERE "leadId" = ${o} AND NOT EXISTS (SELECT 1 FROM ${Prisma.raw(`"${t}"`)} WHERE "leadId" = ${mainId})`);
        if (n) moved[t] = (moved[t] ?? 0) + n;
      }
      const left = await tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) AS n FROM ${Prisma.raw(`"${t}"`)} WHERE "leadId" IN (${O})`);
      if (Number(left[0]?.n)) kept.push(t);
    }
    if (tables.AdsExport) {
      const n = await tx.$executeRaw(Prisma.sql`UPDATE "AdsExport" a SET "leadId" = ${mainId} WHERE a."leadId" IN (${O}) AND NOT EXISTS (SELECT 1 FROM "AdsExport" b WHERE b."leadId" = ${mainId} AND b."event" = a."event")`);
      if (n) moved.AdsExport = n;
    }
    if (tables.LeadRelation) {
      // зв'язки всередині групи зникають; зв'язки з іншими лідами переходять до основного (без дублів і без зв'язку «сам із собою»)
      await tx.$executeRaw(Prisma.sql`DELETE FROM "LeadRelation" WHERE ("leadId" IN (${O}) OR "leadId" = ${mainId}) AND ("mainId" IN (${O}) OR "mainId" = ${mainId})`);
      await tx.$executeRaw(Prisma.sql`UPDATE "LeadRelation" r SET "leadId" = ${mainId} WHERE r."leadId" IN (${O}) AND NOT EXISTS (SELECT 1 FROM "LeadRelation" x WHERE x."leadId" = ${mainId} AND x."mainId" = r."mainId")`);
      await tx.$executeRaw(Prisma.sql`UPDATE "LeadRelation" r SET "mainId" = ${mainId} WHERE r."mainId" IN (${O}) AND NOT EXISTS (SELECT 1 FROM "LeadRelation" x WHERE x."mainId" = ${mainId} AND x."leadId" = r."leadId")`);
    }
    // посилання інших лідів на тих, що зливаються: «створено з ліда», партнер, ручні зв'язки
    await tx.$executeRaw(Prisma.sql`UPDATE "Lead" SET "sourceLeadId" = ${mainId} WHERE "sourceLeadId" IN (${O})`);
    await tx.$executeRaw(Prisma.sql`UPDATE "Lead" SET "partnerId" = ${mainId} WHERE "partnerId" IN (${O})`);
    for (const o of others) await tx.$executeRaw(Prisma.sql`UPDATE "Lead" SET "links" = array_remove(array_replace("links", ${o}, ${mainId}), ${o}) WHERE ${o} = ANY("links") AND "id" <> ${mainId}`);
    if (Object.keys(data).length) await tx.lead.update({ where: { id: mainId }, data: data as Prisma.LeadUpdateInput });
    await tx.activity.create({ data: { leadId: mainId, type: "NOTE", content: `Об'єднано з ${rest.map((l) => `#${l.number} ${l.name}`).join(", ")} (${access.name || "Невідомо"}). Історію, розмови, чати й оплати перенесено сюди.` } });
    await tx.lead.deleteMany({ where: { id: { in: others } } });
  }, { timeout: 60_000 });

  const counts = Object.entries(moved).map(([t, n]) => `${t}: ${n}`).join(", ");
  await writeAudit({
    actor: access.name, entity: "lead", entityId: mainId, leadId: mainId, action: "merge",
    summary: `Об'єднав ліди ${rest.map((l) => `#${l.number}`).join(", ")} → #${main.number}${counts ? ` (перенесено: ${counts})` : ""}${kept.length ? `; лишились основного: ${kept.join(", ")}` : ""}`,
    changes: [
      ...rest.map((l) => ({ label: `Лід #${l.number}`, from: [l.name, l.phone, l.telegram ? `tg ${l.telegram}` : null, l.email].filter(Boolean).join(" · "), to: "видалено, усе в основному" })),
      ...changes.map((c) => ({ ...c, label: LEAD_FIELD_LABELS[c.label] ?? c.label })),
    ],
  });
  return { ok: true, mainId, removed: others.length, moved, kept };
}
