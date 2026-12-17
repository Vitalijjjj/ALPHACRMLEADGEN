// Bot API for the owner's AI bot (night 17.12, block 12). Auth: `Authorization: Bearer $CRM_BOT_API_TOKEN`; a rate limit;
// no deletes. Every change goes through leadOpsServer.ts with by = "bot" → LeadAction userId «bot» («AI-бот») + a history note.
// `dryRun=true` (query or body) returns what would change and writes nothing.
import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema } from "@/lib/db";
import { getCrmSettings } from "@/lib/crmSettingsServer";
import { resolveStage, type CrmSettings } from "@/lib/crmSettings";
import { lastActionsFor } from "@/lib/leadActionsServer";
import { callQueue, stalePrepayments, DEFAULT_STAGE_TEMPLATES, type QueueLead } from "@/lib/callQueue";
import { DEFAULT_TZ, hm, zoned, zonedToUtc } from "@/lib/ownerTime";
import type { OpResult } from "@/lib/leadOpsServer";

export const RATE_PER_MIN = 60;

export function tokenOk(header: string | null, want = process.env.CRM_BOT_API_TOKEN): boolean {
  if (!want || want.length < 16 || !header?.startsWith("Bearer ")) return false;
  const a = Buffer.from(want), b = Buffer.from(header.slice(7).trim());
  return a.length === b.length && timingSafeEqual(a, b);
}

let ready: Promise<unknown> | null = null;
function ensureRateTable() {
  ready ??= db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "BotApiRate" ("bucket" TEXT PRIMARY KEY, "n" INTEGER NOT NULL DEFAULT 0)`).catch((e) => { ready = null; throw e; });
  return ready;
}
/** fixed one-minute window shared by every server instance (DB counter) */
export async function rateOk(now = new Date(), limit = RATE_PER_MIN): Promise<boolean> {
  await ensureRateTable();
  const bucket = now.toISOString().slice(0, 16);
  const r = await db.$queryRaw<{ n: number }[]>`INSERT INTO "BotApiRate" ("bucket","n") VALUES (${bucket}, 1)
    ON CONFLICT ("bucket") DO UPDATE SET "n" = "BotApiRate"."n" + 1 RETURNING "n"`;
  if (now.getUTCSeconds() < 2) await db.$executeRaw`DELETE FROM "BotApiRate" WHERE "bucket" < ${new Date(now.getTime() - 3600_000).toISOString().slice(0, 16)}`;
  return (r[0]?.n ?? 0) <= limit;
}

/** the gate of every endpoint: 401 / 429 or null */
export async function gate(req: NextRequest): Promise<NextResponse | null> {
  if (!tokenOk(req.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await rateOk())) return NextResponse.json({ error: "Забагато запитів — спробуй за хвилину" }, { status: 429, headers: { "Retry-After": "60" } });
  await ensureSchema();
  return null;
}

export const isDry = (req: NextRequest, body?: Record<string, unknown>) => req.nextUrl.searchParams.get("dryRun") === "true" || body?.dryRun === true;
export const reply = (r: OpResult, dryRun: boolean) => (r.ok
  ? NextResponse.json({ ok: true, dryRun, changed: r.changed, ...(r.would ? { would: r.would } : {}), ...(r.result ? { result: r.result } : {}) })
  : NextResponse.json({ ok: false, error: r.error }, { status: r.status ?? 400 }));

/** «#123» / «123» → number; a cuid → id */
export function parseRef(ref: string): { number: number } | { id: string } | null {
  const r = decodeURIComponent(ref).trim();
  if (/^#?\d{1,7}$/.test(r)) return { number: Number(r.replace("#", "")) };
  if (/^[a-z0-9]{20,40}$/i.test(r)) return { id: r };
  return null;
}
export async function findLead(ref: string) {
  const p = parseRef(ref);
  if (!p) return null;
  return db.lead.findFirst({ where: "number" in p ? { number: p.number } : { id: p.id } });
}

/** search: «#123» → that number; digits (≥ 5) → phone; else name / project / Instagram / Telegram / email */
export async function searchLeads(q: string, settings: CrmSettings) {
  const s = q.trim();
  if (!s) return [];
  const digits = s.replace(/\D/g, "");
  const where = /^#\d+$/.test(s) ? { number: Number(s.slice(1)) }
    : digits.length >= 5 && /^[+\d\s()-]+$/.test(s) ? { phone: { contains: digits.slice(-9) } }
    : { OR: [{ name: { contains: s, mode: "insensitive" as const } }, { projectName: { contains: s, mode: "insensitive" as const } }, { instagram: { contains: s.replace(/^@/, ""), mode: "insensitive" as const } }, { telegram: { contains: s.replace(/^@/, ""), mode: "insensitive" as const } }, { email: { contains: s, mode: "insensitive" as const } }] };
  const rows = await db.lead.findMany({ where, take: 20, orderBy: { number: "desc" }, select: { id: true, number: true, name: true, projectName: true, phone: true, status: true, funnelId: true, closeReason: true } });
  return rows.map((r) => ({ id: r.id, number: r.number, name: r.name, projectName: r.projectName, phone: r.phone, stage: resolveStage(settings, r).stage.label, status: r.status, funnel: settings.funnels.find((f) => f.id === r.funnelId)?.name ?? settings.funnels[0]?.name ?? "" }));
}

export async function leadCard(id: string, settings: CrmSettings) {
  const l = await db.lead.findUnique({
    where: { id },
    include: {
      activities: { where: { type: "NOTE" }, orderBy: { createdAt: "desc" }, take: 10, select: { content: true, createdAt: true } },
      tasks: { where: { status: { not: "DONE" } }, orderBy: { deadline: "asc" }, select: { id: true, title: true, deadline: true, status: true } },
    },
  });
  if (!l) return null;
  const { stage, funnel } = resolveStage(settings, l);
  const pick = ["name", "projectName", "phone", "email", "telegram", "instagram", "niche", "geo", "service", "budget", "siteWhen", "amount", "currency", "source", "sourceDetail", "messenger", "caseUrl"] as const;
  return {
    id: l.id, number: l.number, funnel: funnel.name, stage: { id: stage.id, label: stage.label, kind: stage.kind },
    stages: funnel.stages.map((s) => ({ id: s.id, label: s.label, kind: s.kind })),
    fields: Object.fromEntries(pick.map((k) => [k, (l as Record<string, unknown>)[k] ?? null])),
    comments: l.activities.map((a) => ({ text: a.content, at: a.createdAt.toISOString() })),
    tasks: l.tasks.map((t) => ({ id: t.id, title: t.title, deadline: t.deadline?.toISOString() ?? null })),
    meeting: l.kpAt ? { at: l.kpAt.toISOString() } : null,
    agreedCall: l.calendarAt ? { at: l.calendarAt.toISOString(), what: l.calendarStatus } : null,
    createdAt: l.createdAt.toISOString(),
  };
}

async function ownerZone() {
  const rows = await db.setting.findMany({ where: { key: { in: ["ownerTimeZone", "workdayStart", "ownerBot"] } } });
  const v = (k: string) => rows.find((r) => r.key === k)?.value;
  const tz = typeof v("ownerTimeZone") === "string" ? String(v("ownerTimeZone")) : DEFAULT_TZ;
  let okTz = DEFAULT_TZ; try { new Intl.DateTimeFormat("en", { timeZone: tz }); okTz = tz; } catch { /* default */ }
  const ws = typeof v("workdayStart") === "string" && Number.isFinite(hm(String(v("workdayStart")))) ? String(v("workdayStart")) : "12:00";
  const bot = (v("ownerBot") && typeof v("ownerBot") === "object" ? v("ownerBot") : {}) as Record<string, unknown>;
  const prepay = Number.isInteger(bot.prepaymentDays) ? (bot.prepaymentDays as number) : 3;
  const templates = { ...DEFAULT_STAGE_TEMPLATES, ...((bot.stageTemplates && typeof bot.stageTemplates === "object" ? bot.stageTemplates : {}) as Record<string, string>) };
  return { tz: okTz, workdayStart: ws, prepay, templates };
}

async function salesLeads(settings: CrmSettings): Promise<QueueLead[]> {
  const sales = settings.funnels.filter((f) => !f.payments).map((f) => f.id);
  const first = settings.funnels[0]?.id;
  const rows = await db.lead.findMany({
    where: { closedAt: null, OR: [{ funnelId: { in: sales } }, ...(first && sales.includes(first) ? [{ funnelId: null }] : [])] },
    select: { id: true, number: true, name: true, phone: true, status: true, funnelId: true, closeReason: true, calendarAt: true, pushAt: true, createdAt: true },
    orderBy: { number: "desc" }, take: 500,
  });
  const last = await lastActionsFor(rows.map((r) => r.id));
  return rows.map((r) => { const { stage } = resolveStage(settings, r); return { id: r.id, number: r.number, name: r.name, phone: r.phone, status: r.status, stageLabel: stage.label, stageKind: stage.kind, calendarAt: r.calendarAt, pushAt: r.pushAt, lastActionAt: last[r.id] ?? null, createdAt: r.createdAt }; });
}

export async function queueAndPlan(now = new Date()) {
  const settings = await getCrmSettings();
  const z = await ownerZone();
  const leads = await salesLeads(settings);
  const queue = callQueue(leads, now, z.tz).map((e) => ({ id: e.id, number: e.number, name: e.name, phone: e.phone, stage: e.stageLabel, status: e.status, idleDays: e.idleDays, agreedAt: e.agreedAt?.toISOString() ?? null, template: z.templates[e.status] ?? null }));
  const day = zoned(now, z.tz).day;
  const from = zonedToUtc(day, "00:00", z.tz), to = new Date(zonedToUtc(day, "23:59", z.tz).getTime() + 59_999);
  const meetings = (await db.lead.findMany({ where: { kpAt: { gte: from, lte: to }, closedAt: null }, select: { id: true, number: true, name: true, kpAt: true }, orderBy: { kpAt: "asc" } }))
    .map((m) => ({ id: m.id, number: m.number, name: m.name, at: m.kpAt!.toISOString(), local: zoned(m.kpAt!, z.tz).time }));
  const tasks = (await db.task.findMany({ where: { status: { not: "DONE" }, deadline: { gte: from, lte: to } }, select: { id: true, title: true, deadline: true, leadId: true }, orderBy: { deadline: "asc" } }))
    .map((t) => ({ id: t.id, title: t.title, deadline: t.deadline!.toISOString(), leadId: t.leadId }));
  const prepay = stalePrepayments(leads, now, z.prepay).map((e) => ({ id: e.id, number: e.number, name: e.name, idleDays: e.idleDays }));
  return { timeZone: z.tz, day, workdayStart: z.workdayStart, meetings, tasks, queue, prepayment: prepay };
}
