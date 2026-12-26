// «Можливі дублі» — сервер: групи, «Це різні люди» (лінива таблиця LeadDupDismiss, лише CREATE … IF NOT EXISTS),
// «Об'єднати» — одна транзакція: усе, що належить іншим лідам, переходить до основного, інші ліди видаляються, запис у журнал змін.
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { Access } from "@/lib/access";
import type { CrmSettings } from "@/lib/crmSettings";
import { canLead, visibleLeadsWhere } from "@/lib/accessServer";
import { writeAudit } from "@/lib/auditLogServer";
import { LEAD_FIELD_LABELS } from "@/lib/auditLog";
import { findGroups, groupKey, isDismissed, mergedFields, suggestMain, type GroupView, type MergeLead, type MergedView } from "@/lib/possibleDuplicates";
export type { GroupView, MergedView };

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

export type MergeResult = { ok: true; mainId: string; mergeId: string; removed: number; moved: Record<string, number>; kept: string[] } | { error: string; status: number };

// Архів об'єднань (лінива таблиця, лише CREATE … IF NOT EXISTS): повний знімок кожного злитого ліда і всього, що від нього залежало,
// і звідки саме перенесено кожен запис — щоб «Скасувати об'єднання» повернуло все як було. Через 30 днів нічна задача видаляє запис.
export const MERGE_KEEP_DAYS = 30;
let mergeReady: Promise<unknown> | null = null;
export function ensureMergeArchive() {
  mergeReady ??= (async () => {
    await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "LeadMerge" (
      "id" TEXT PRIMARY KEY, "mainId" TEXT NOT NULL, "ids" TEXT[] NOT NULL, "numbers" INTEGER[] NOT NULL, "names" TEXT[] NOT NULL,
      "actor" TEXT NOT NULL, "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "purgeAt" TIMESTAMPTZ(3) NOT NULL,
      "undoneAt" TIMESTAMPTZ(3), "data" JSONB NOT NULL)`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "LeadMerge_mainId_idx" ON "LeadMerge" ("mainId")`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "LeadMerge_purgeAt_idx" ON "LeadMerge" ("purgeAt")`);
  })().catch((e) => { mergeReady = null; throw e; });
  return mergeReady;
}

type Moved = { table: string; col: string; rows: { id: string; from: string }[] };
type MergeData = {
  leads: Record<string, unknown>[];                       // row_to_json кожного злитого ліда
  cascaded: { table: string; rows: Record<string, unknown>[] }[]; // те, що видалилося б разом із лідом (знімок)
  relDeleted: Record<string, unknown>[];                  // зв'язки всередині групи, які прибрано
  moved: Moved[];                                         // рядки з id: звідки перенесено
  one: { table: string; from: string }[];                 // «один рядок на лід», що перейшов до основного
  ads: { from: string; event: string }[];
  refs: { col: "sourceLeadId" | "partnerId"; rows: { id: string; from: string }[] }[];
  links: { id: string; from: string }[];
  fields: Record<string, { before: unknown; after: unknown }>; // поля основного, які доповнено
  noteId: string;
};

const q = (t: string) => Prisma.raw(`"${t}"`);
async function fkTables(): Promise<{ table: string; col: string }[]> {
  return db.$queryRaw<{ table: string; col: string }[]>`SELECT c.conrelid::regclass::text AS "table", a.attname::text AS col FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey) WHERE c.contype = 'f' AND c.confrelid = '"Lead"'::regclass`;
}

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

  await ensureMergeArchive();
  const tables = Object.fromEntries(await Promise.all([...MOVE.filter((m) => m.lazy).map((m) => m.table), ...ONE, "AdsExport", "LeadRelation"].map(async (t) => [t, await exists(t)] as const)));
  const fks = await fkTables();
  const { data, changes } = mergedFields(main as unknown as MergeLead, rest as unknown as MergeLead[]);
  const moved: Record<string, number> = {};
  const kept: string[] = [];
  const O = Prisma.join(others);
  const mergeId = randomUUID();
  const actor = access.name || "Невідомо";
  await db.$transaction(async (tx) => {
    const J: MergeData = { leads: [], cascaded: [], relDeleted: [], moved: [], one: [], ads: [], refs: [], links: [], fields: {}, noteId: "" };
    J.leads = (await tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT row_to_json(l) AS j FROM "Lead" l WHERE l."id" IN (${O})`)).map((r) => r.j);
    for (const m of MOVE) {
      if (m.lazy && !tables[m.table]) continue;
      const rows = await tx.$queryRaw<{ id: string; from: string }[]>(Prisma.sql`SELECT "id", ${q(m.col)} AS "from" FROM ${q(m.table)} WHERE ${q(m.col)} IN (${O})`);
      if (!rows.length) continue;
      await tx.$executeRaw(Prisma.sql`UPDATE ${q(m.table)} SET ${q(m.col)} = ${mainId} WHERE ${q(m.col)} IN (${O})`);
      J.moved.push({ table: m.table, col: m.col, rows });
      moved[m.table] = rows.length;
    }
    for (const t of ONE) {
      if (!tables[t]) continue;
      for (const o of others) {
        const n = await tx.$executeRaw(Prisma.sql`UPDATE ${q(t)} SET "leadId" = ${mainId} WHERE "leadId" = ${o} AND NOT EXISTS (SELECT 1 FROM ${q(t)} WHERE "leadId" = ${mainId})`);
        if (n) { moved[t] = (moved[t] ?? 0) + n; J.one.push({ table: t, from: o }); }
      }
      const left = await tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) AS n FROM ${q(t)} WHERE "leadId" IN (${O})`);
      if (Number(left[0]?.n)) { kept.push(t); if (!fks.some((f) => f.table === `"${t}"` || f.table === t)) J.cascaded.push({ table: t, rows: (await tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT row_to_json(x) AS j FROM ${q(t)} x WHERE x."leadId" IN (${O})`)).map((r) => r.j) }); }
    }
    if (tables.AdsExport) {
      J.ads = await tx.$queryRaw<{ from: string; event: string }[]>(Prisma.sql`UPDATE "AdsExport" a SET "leadId" = ${mainId} FROM (SELECT "leadId" AS f, "event" AS e FROM "AdsExport" WHERE "leadId" IN (${O})) s
        WHERE a."leadId" = s.f AND a."event" = s.e AND NOT EXISTS (SELECT 1 FROM "AdsExport" b WHERE b."leadId" = ${mainId} AND b."event" = a."event") RETURNING s.f AS "from", s.e AS "event"`);
      if (J.ads.length) moved.AdsExport = J.ads.length;
    }
    if (tables.LeadRelation) {
      J.relDeleted = (await tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`DELETE FROM "LeadRelation" r WHERE (r."leadId" IN (${O}) OR r."leadId" = ${mainId}) AND (r."mainId" IN (${O}) OR r."mainId" = ${mainId}) RETURNING row_to_json(r) AS j`)).map((r) => r.j);
      for (const col of ["leadId", "mainId"] as const) {
        const other = col === "leadId" ? "mainId" : "leadId";
        const rows = await tx.$queryRaw<{ id: string; from: string }[]>(Prisma.sql`UPDATE "LeadRelation" r SET ${q(col)} = ${mainId} FROM (SELECT "id" AS i, ${q(col)} AS f FROM "LeadRelation" WHERE ${q(col)} IN (${O})) s
          WHERE r."id" = s.i AND NOT EXISTS (SELECT 1 FROM "LeadRelation" x WHERE x.${q(col)} = ${mainId} AND x.${q(other)} = r.${q(other)}) RETURNING s.i AS "id", s.f AS "from"`);
        if (rows.length) J.moved.push({ table: "LeadRelation", col, rows });
      }
    }
    // посилання інших лідів на тих, що зливаються: «створено з ліда», партнер, ручні зв'язки
    for (const col of ["sourceLeadId", "partnerId"] as const) {
      const rows = await tx.$queryRaw<{ id: string; from: string }[]>(Prisma.sql`UPDATE "Lead" l SET ${q(col)} = ${mainId} FROM (SELECT "id" AS i, ${q(col)} AS f FROM "Lead" WHERE ${q(col)} IN (${O})) s WHERE l."id" = s.i RETURNING s.i AS "id", s.f AS "from"`);
      if (rows.length) J.refs.push({ col, rows });
    }
    for (const o of others) {
      const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`UPDATE "Lead" SET "links" = array_remove(array_replace("links", ${o}, ${mainId}), ${o}) WHERE ${o} = ANY("links") AND "id" <> ${mainId} RETURNING "id"`);
      J.links.push(...rows.map((r) => ({ id: r.id, from: o })));
    }
    if (Object.keys(data).length) {
      for (const k of Object.keys(data)) J.fields[k] = { before: (main as Record<string, unknown>)[k] ?? null, after: data[k] ?? null };
      await tx.lead.update({ where: { id: mainId }, data: data as Prisma.LeadUpdateInput });
    }
    J.noteId = (await tx.activity.create({ data: { leadId: mainId, type: "NOTE", content: `Об'єднано з ${rest.map((l) => `#${l.number} ${l.name}`).join(", ")} (${actor}). Історію, розмови, чати й оплати перенесено сюди. Скасувати можна ${MERGE_KEEP_DAYS} днів: Ліди → «Дублі».` } })).id;
    // усе, що ще посилається на злиті ліди через зовнішній ключ (конфлікти «один рядок на лід», нові таблиці), — у знімок
    for (const f of fks) {
      const t = f.table.replace(/^"|"$/g, "");
      if (J.cascaded.some((c) => c.table === t)) continue;
      const rows = (await tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT row_to_json(x) AS j FROM ${q(t)} x WHERE x.${q(f.col)} IN (${O})`)).map((r) => r.j);
      if (rows.length) J.cascaded.push({ table: t, rows });
    }
    await tx.$executeRaw`INSERT INTO "LeadMerge" ("id","mainId","ids","numbers","names","actor","purgeAt","data")
      VALUES (${mergeId}, ${mainId}, ${others}, ${rest.map((l) => l.number)}, ${rest.map((l) => l.name)}, ${actor}, ${new Date(Date.now() + MERGE_KEEP_DAYS * 86_400_000)}, ${JSON.stringify(J)}::jsonb)`;
    await tx.lead.deleteMany({ where: { id: { in: others } } });
  }, { timeout: 60_000 });

  const counts = Object.entries(moved).map(([t, n]) => `${t}: ${n}`).join(", ");
  await writeAudit({
    actor: access.name, entity: "lead", entityId: mainId, leadId: mainId, action: "merge",
    summary: `Об'єднав ліди ${rest.map((l) => `#${l.number}`).join(", ")} → #${main.number}${counts ? ` (перенесено: ${counts})` : ""}${kept.length ? `; лишились основного: ${kept.join(", ")}` : ""}; в архіві ${MERGE_KEEP_DAYS} днів`,
    changes: [
      ...rest.map((l) => ({ label: `Лід #${l.number}`, from: [l.name, l.phone, l.telegram ? `tg ${l.telegram}` : null, l.email].filter(Boolean).join(" · "), to: `в архіві «об'єднано з #${main.number}»` })),
      ...changes.map((c) => ({ ...c, label: LEAD_FIELD_LABELS[c.label] ?? c.label })),
    ],
  });
  return { ok: true, mainId, mergeId, removed: others.length, moved, kept };
}


/** об'єднання, які ще можна скасувати (не скасовані, не старші за 30 днів), серед основних лідів, яких бачить користувач */
export async function listMerges(access: Access, settings: CrmSettings): Promise<MergedView[]> {
  await ensureMergeArchive();
  const rows = await db.$queryRaw<{ id: string; mainId: string; numbers: number[]; names: string[]; actor: string; at: Date; purgeAt: Date }[]>`
    SELECT "id","mainId","numbers","names","actor","at","purgeAt" FROM "LeadMerge" WHERE "undoneAt" IS NULL AND "purgeAt" > now() ORDER BY "at" DESC LIMIT 200`;
  if (!rows.length) return [];
  const where = visibleLeadsWhere(access, settings) ?? {};
  const mains = await db.lead.findMany({ where: { AND: [where, { id: { in: rows.map((r) => r.mainId) } }] }, select: { id: true, number: true, name: true } });
  const byId = new Map(mains.map((m) => [m.id, m]));
  return rows.filter((r) => byId.has(r.mainId)).map((r) => ({ id: r.id, mainId: r.mainId, mainNumber: byId.get(r.mainId)!.number, mainName: byId.get(r.mainId)!.name, numbers: r.numbers, names: r.names, actor: r.actor, at: r.at.toISOString(), purgeAt: r.purgeAt.toISOString() }));
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** «Скасувати об'єднання»: ліди повертаються з тими самими id і номерами, перенесені записи — до них, поля основного — як були (якщо їх відтоді не змінювали) */
export async function undoMerge(access: Access, settings: CrmSettings, mergeId: string): Promise<{ ok: true; restored: number } | { error: string; status: number }> {
  await ensureMergeArchive();
  const m = (await db.$queryRaw<{ id: string; mainId: string; ids: string[]; numbers: number[]; undoneAt: Date | null; purgeAt: Date; data: MergeData }[]>`
    SELECT "id","mainId","ids","numbers","undoneAt","purgeAt","data" FROM "LeadMerge" WHERE "id" = ${mergeId}`)[0];
  if (!m) return { error: "Об'єднання не знайдено", status: 404 };
  if (m.undoneAt) return { error: "Це об'єднання вже скасовано", status: 409 };
  if (m.purgeAt.getTime() < Date.now()) return { error: `Минуло ${MERGE_KEEP_DAYS} днів — скасувати вже не можна`, status: 410 };
  const main = await db.lead.findUnique({ where: { id: m.mainId } });
  if (!main) return { error: "Основний лід видалено — скасувати неможливо", status: 409 };
  const funnels = [main.funnelId, ...m.data.leads.map((l) => (l.funnelId as string | null) ?? null)];
  if (funnels.some((f) => !canLead(access, settings, f, "edit"))) return { error: "Немає права змінювати ці ліди", status: 403 };
  if (await db.lead.count({ where: { id: { in: m.ids } } })) return { error: "Лід з таким id уже існує — скасувати неможливо", status: 409 };
  const J = m.data;
  await db.$transaction(async (tx) => {
    for (const l of J.leads) await tx.$executeRaw`INSERT INTO "Lead" SELECT * FROM json_populate_record(NULL::"Lead", ${JSON.stringify(l)}::json)`;
    for (const c of J.cascaded) for (const r of c.rows) await tx.$executeRaw(Prisma.sql`INSERT INTO ${q(c.table)} SELECT * FROM json_populate_record(NULL::${q(c.table)}, ${JSON.stringify(r)}::json) ON CONFLICT DO NOTHING`);
    for (const mv of J.moved) {
      const byFrom = new Map<string, string[]>();
      for (const r of mv.rows) byFrom.set(r.from, [...(byFrom.get(r.from) ?? []), r.id]);
      for (const [from, rowIds] of byFrom) await tx.$executeRaw(Prisma.sql`UPDATE ${q(mv.table)} SET ${q(mv.col)} = ${from} WHERE "id" IN (${Prisma.join(rowIds)}) AND ${q(mv.col)} = ${m.mainId}`);
    }
    for (const o of J.one) await tx.$executeRaw(Prisma.sql`UPDATE ${q(o.table)} SET "leadId" = ${o.from} WHERE "leadId" = ${m.mainId}`);
    for (const a of J.ads) await tx.$executeRaw`UPDATE "AdsExport" SET "leadId" = ${a.from} WHERE "leadId" = ${m.mainId} AND "event" = ${a.event}`;
    for (const r of J.relDeleted) await tx.$executeRaw`INSERT INTO "LeadRelation" SELECT * FROM json_populate_record(NULL::"LeadRelation", ${JSON.stringify(r)}::json) ON CONFLICT DO NOTHING`;
    for (const ref of J.refs) for (const r of ref.rows) await tx.$executeRaw(Prisma.sql`UPDATE "Lead" SET ${q(ref.col)} = ${r.from} WHERE "id" = ${r.id} AND ${q(ref.col)} = ${m.mainId}`);
    for (const l of J.links) await tx.$executeRaw`UPDATE "Lead" SET "links" = CASE WHEN ${l.from} = ANY("links") THEN "links" ELSE array_append(array_remove("links", ${m.mainId}), ${l.from}) END WHERE "id" = ${l.id}`;
    const cur = main as Record<string, unknown>;
    const back: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(J.fields)) if (same(cur[k], v.after)) back[k] = v.before;
    if (Object.keys(back).length) await tx.lead.update({ where: { id: m.mainId }, data: back as Prisma.LeadUpdateInput });
    if (J.noteId) await tx.activity.deleteMany({ where: { id: J.noteId } });
    await tx.$executeRaw`UPDATE "LeadMerge" SET "undoneAt" = now() WHERE "id" = ${mergeId}`;
  }, { timeout: 60_000 });
  await writeAudit({ actor: access.name, entity: "lead", entityId: m.mainId, leadId: m.mainId, action: "update", summary: `Скасовано об'єднання: ліди ${m.numbers.map((n) => `#${n}`).join(", ")} повернуто з архіву`, changes: m.numbers.map((n) => ({ label: `Лід #${n}`, from: "в архіві", to: "повернуто" })) });
  return { ok: true, restored: m.ids.length };
}

/** нічна задача: остаточно видаляє архів об'єднань, старших за 30 днів (і скасовані — теж через 30 днів) */
export async function purgeMerges(now = new Date()): Promise<number> {
  await ensureMergeArchive();
  return db.$executeRaw`DELETE FROM "LeadMerge" WHERE "purgeAt" <= ${now}`;
}
