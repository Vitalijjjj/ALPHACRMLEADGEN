// Events for the owner's AI bot (block 11, now through the outbox — the CRM never calls Telegram). Server part:
//   · produceDue(now) — at every claim: meeting reminders (120/60/30/10/0), «Закинь клієнту», task reminders, the morning plan,
//     the first call of the day; each only once (outbox dedupKey);
//   · notifyOwnerNewLead — lead.new / lead.repeat at once; ensurePushTask — the «Запушити» task + task.auto_push;
//   · data for the plan, the call queue, the meeting / task / lead objects of events and of the REST answers.
// Lazy tables (nothing on existing tables): BotTaskMute (tasks with no reminders), BotQueueSkip («Пропустити» / «Пізніше»).
import { createHmac, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { getCrmSettings } from "@/lib/crmSettingsServer";
import { resolveStage, type CrmSettings } from "@/lib/crmSettings";
import { lastActionsFor } from "@/lib/leadActionsServer";
import { callQueue, stalePrepayments, type QueueEntry, type QueueLead } from "@/lib/callQueue";
import { addWorkdays, zoned, zonedToUtc } from "@/lib/ownerTime";
import {
  KEYS, PUSH_KIND, PUSH_TITLE, normalizeOwnerBot, dueAt, dueInstant, deliverAt, clientText, clientLang, leadUrl, gcalLink, icsText,
  type Due, type OwnerBotSettings, type Meeting, type TaskRow,
} from "@/lib/ownerBot";
import { createTask, onStageChange } from "@/lib/leadOpsServer";
import { maskPhone, timePair, type EventPayload, type Recipient } from "@/lib/botCore";
import { getPeople, ownerOf, recipientFor } from "@/lib/botAuthServer";
import { enqueue } from "@/lib/botOutboxServer";

export function appUrl(): string {
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return (process.env.APP_URL || (prod ? `https://${prod}` : process.env.NEXTAUTH_URL) || "").replace(/\/+$/, "");
}
export const crmUrl = (path: string) => `${appUrl()}${path}`;

// ── tables & settings ──
let ready: Promise<unknown> | null = null;
export function ensureBotTables() {
  ready ??= (async () => {
    await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "BotTaskMute" ("taskId" TEXT PRIMARY KEY, "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "BotQueueSkip" ("leadId" TEXT PRIMARY KEY, "until" TIMESTAMPTZ(3) NOT NULL)`);
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

export async function getOwnerBot(): Promise<OwnerBotSettings> {
  const rows = await db.setting.findMany({ where: { key: { in: Object.values(KEYS) } } });
  const v = (k: string) => rows.find((r) => r.key === k)?.value;
  return normalizeOwnerBot({ tz: v(KEYS.tz), workday: v(KEYS.workday), bot: v(KEYS.bot) });
}

// ── objects of events and answers (url + ISO with Z + …Local; phones masked unless needed for dialing) ──
type LeadLite = { id: string; number: number; name: string; phone: string | null; status?: string; funnelId?: string | null; closeReason?: string | null };
export function leadObj(l: LeadLite, s: OwnerBotSettings, o: { phone?: boolean; settings?: CrmSettings } = {}) {
  const stage = o.settings && l.status ? resolveStage(o.settings, { status: l.status, funnelId: l.funnelId ?? null, closeReason: l.closeReason ?? null }).stage : null;
  return {
    id: l.id, code: `#${l.number}`, number: l.number, url: leadUrl(appUrl(), l.number), name: l.name,
    ...(o.phone ? { phone: l.phone } : { phoneMasked: maskPhone(l.phone) }),
    ...(stage ? { stage: { id: stage.id, label: stage.label } } : {}),
  };
}
export function taskObj(t: TaskRow & { status?: string }, s: OwnerBotSettings) {
  return {
    id: t.id, code: `T-${t.id}`, url: t.leadNumber ? leadUrl(appUrl(), t.leadNumber) : crmUrl("/tasks"), title: t.title, assignee: t.assignee,
    ...timePair("dueAt", t.deadline, s.tz), ...(t.status ? { status: t.status } : {}),
    lead: t.leadNumber ? { code: `#${t.leadNumber}`, url: leadUrl(appUrl(), t.leadNumber), name: t.leadName ?? "" } : null,
  };
}
export function meetingObj(m: Meeting, s: OwnerBotSettings) {
  return { leadId: m.leadId, code: `#${m.number}`, url: leadUrl(appUrl(), m.number), name: m.name, ...timePair("at", m.at, s.tz), atKyiv: zoned(m.at, "Europe/Kyiv").time };
}
export function queueObj(e: QueueEntry, s: OwnerBotSettings) {
  return {
    lead: { id: e.id, code: `#${e.number}`, url: leadUrl(appUrl(), e.number), name: e.name, phone: e.phone },
    stage: { id: e.status, label: e.stageLabel }, idleDays: e.idleDays, ...timePair("agreedAt", e.agreedAt, s.tz), template: s.stageTemplates[e.status] ?? null,
  };
}
const base = (recipients: Recipient[], buttons: string[]): Pick<EventPayload, "recipients" | "chatId" | "buttons"> => ({ recipients, chatId: null, buttons });

// ── data ──
const ACTIVE_LIMIT = 500;
export async function salesLeads(settings: CrmSettings): Promise<QueueLead[]> {
  const sales = settings.funnels.filter((f) => !f.payments).map((f) => f.id);
  const first = settings.funnels[0]?.id;
  const rows = await db.lead.findMany({
    where: { closedAt: null, OR: [{ funnelId: { in: sales } }, ...(first && sales.includes(first) ? [{ funnelId: null }] : [])] },
    select: { id: true, number: true, name: true, phone: true, status: true, funnelId: true, closeReason: true, calendarAt: true, pushAt: true, createdAt: true },
    orderBy: { number: "desc" }, take: ACTIVE_LIMIT,
  });
  const last = await lastActionsFor(rows.map((r) => r.id));
  return rows.map((r) => {
    const { stage } = resolveStage(settings, r);
    return { id: r.id, number: r.number, name: r.name, phone: r.phone, status: r.status, stageLabel: stage.label, stageKind: stage.kind, calendarAt: r.calendarAt, pushAt: r.pushAt, lastActionAt: last[r.id] ?? null, createdAt: r.createdAt };
  });
}

export async function meetingsBetween(s: OwnerBotSettings, from: Date, to: Date): Promise<Meeting[]> {
  const rows = await db.lead.findMany({ where: { kpAt: { gte: from, lte: to }, closedAt: null }, select: { id: true, number: true, name: true, phone: true, kpAt: true, customFields: true }, orderBy: { kpAt: "asc" } });
  return rows.map((r) => ({ leadId: r.id, number: r.number, name: r.name, phone: r.phone, at: r.kpAt!, lang: clientLang(r.customFields, s) }));
}

export async function openTasksBetween(from: Date, to: Date): Promise<TaskRow[]> {
  await ensureBotTables();
  const rows = await db.$queryRaw<{ id: string; title: string; deadline: Date; leadId: string | null; number: number | null; name: string | null; assignee: string | null }[]>`
    SELECT t."id", t."title", t."deadline", t."leadId", t."assignee", l."number", l."name" FROM "Task" t LEFT JOIN "Lead" l ON l."id" = t."leadId"
    WHERE t."status" <> 'DONE' AND t."deadline" >= ${from} AND t."deadline" <= ${to}
      AND NOT EXISTS (SELECT 1 FROM "BotTaskMute" m WHERE m."taskId" = t."id") ORDER BY t."deadline"`;
  return rows.map((r) => ({ id: r.id, title: r.title, deadline: r.deadline, leadId: r.leadId, leadNumber: r.number, leadName: r.name, assignee: r.assignee }));
}

export function dayBounds(now: Date, s: OwnerBotSettings) {
  const day = zoned(now, s.tz).day;
  return { day, from: zonedToUtc(day, "00:00", s.tz), to: new Date(zonedToUtc(day, "23:59", s.tz).getTime() + 59_999) };
}

async function skipped(now: Date): Promise<Set<string>> {
  await ensureBotTables();
  const r = await db.$queryRaw<{ leadId: string }[]>`SELECT "leadId" FROM "BotQueueSkip" WHERE "until" > ${now}`;
  return new Set(r.map((x) => x.leadId));
}
export async function skipInQueue(leadId: string, until: Date) {
  await ensureBotTables();
  await db.$executeRaw`INSERT INTO "BotQueueSkip" ("leadId","until") VALUES (${leadId}, ${until}) ON CONFLICT ("leadId") DO UPDATE SET "until" = EXCLUDED."until"`;
}

export async function queueNow(now: Date, s: OwnerBotSettings, settings?: CrmSettings) {
  const st = settings ?? (await getCrmSettings());
  return callQueue(await salesLeads(st), now, s.tz, await skipped(now));
}

/** the morning plan (event morning.plan and GET /api/bot/plan) */
export async function buildPlan(now: Date, s: OwnerBotSettings) {
  const settings = await getCrmSettings();
  const { day, from, to } = dayBounds(now, s);
  const leads = await salesLeads(settings);
  const queue = callQueue(leads, now, s.tz);
  return {
    day, timeZone: s.tz, workdayStart: s.workdayStart,
    meetings: (await meetingsBetween(s, from, to)).map((m) => meetingObj(m, s)),
    tasks: (await openTasksBetween(from, to)).map((t) => taskObj(t, s)),
    queue: queue.map((e) => queueObj(e, s)),
    prepayment: stalePrepayments(leads, now, s.prepaymentDays).map((e) => ({ lead: { id: e.id, code: `#${e.number}`, url: leadUrl(appUrl(), e.number), name: e.name }, idleDays: e.idleDays })),
    prepaymentDays: s.prepaymentDays,
  };
}

/** the first contact of the queue (calls.next and POST /api/bot/calls/next) */
export async function nextContact(now: Date, s: OwnerBotSettings) {
  const q = await queueNow(now, s);
  return { contact: q[0] ? queueObj(q[0], s) : null, left: q.length };
}

// ── .ics (a signed public link for the «calendar» button; HMAC with CRON_SECRET; it stops working when the meeting moves) ──
export function icsSig(leadId: string, t: number) {
  return createHmac("sha256", process.env.CRON_SECRET || "-").update(`ics:${leadId}:${t}`).digest("hex").slice(0, 32);
}
export function icsUrl(leadId: string, at: Date): string {
  const b = appUrl();
  if (!b || !process.env.CRON_SECRET) return "";
  return `${b}/api/bot/ics?lead=${leadId}&t=${at.getTime()}&sig=${icsSig(leadId, at.getTime())}`;
}
export function icsOk(leadId: string, t: number, sig: string) {
  if (!process.env.CRON_SECRET) return false;
  const a = Buffer.from(icsSig(leadId, t)), b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}
export async function icsFor(leadId: string, t: number): Promise<string | null> {
  const l = await db.lead.findUnique({ where: { id: leadId }, select: { number: true, name: true, kpAt: true } });
  if (!l?.kpAt || l.kpAt.getTime() !== t) return null;
  return icsText(`crm-meeting-${leadId}-${t}@crm`, `Зустріч #${l.number}${l.name ? ` · ${l.name}` : ""}`, l.kpAt, 60, appUrl() ? leadUrl(appUrl(), l.number) : "");
}

// ── events whose time has come: created at every claim (the bot claims every minute); each once (dedupKey) ──
const MEETING_BUTTONS: Record<number, string[]> = { 120: ["remembered", "calendar", "open"], 0: ["meeting_inprogress", "meeting_held", "meeting_reschedule", "meeting_missed", "open"] };

export async function eventFor(d: Due, s: OwnerBotSettings, now: Date, owner: Recipient, people: Awaited<ReturnType<typeof getPeople>>): Promise<{ type: string; payload: EventPayload } | null> {
  if (d.kind === "meeting") {
    const title = `Зустріч #${d.m.number}${d.m.name ? ` · ${d.m.name}` : ""}`;
    return { type: "meeting.reminder", payload: {
      ...base([owner], MEETING_BUTTONS[d.offset] ?? ["open"]), offset: d.offset, meeting: meetingObj(d.m, s),
      lead: leadObj({ id: d.m.leadId, number: d.m.number, name: d.m.name, phone: d.m.phone }, s),
      ...(d.offset === 120 ? { calendar: { google: gcalLink(title, d.m.at, 60, leadUrl(appUrl(), d.m.number)), ics: icsUrl(d.m.leadId, d.m.at) || null } } : {}),
    } };
  }
  if (d.kind === "client") return { type: "meeting.confirm_client", payload: {
    ...base([owner], ["open"]), meeting: meetingObj(d.m, s), lead: leadObj({ id: d.m.leadId, number: d.m.number, name: d.m.name, phone: d.m.phone }, s, { phone: true }),
    lang: d.m.lang, clientText: clientText(s, d.m),
  } };
  if (d.kind === "task-am" || d.kind === "task-30") return { type: "task.due", payload: {
    ...base([recipientFor(people, d.t.assignee)], ["done", "postpone_tomorrow", "open"]), when: d.kind === "task-am" ? "morning" : "before30", task: taskObj(d.t, s),
  } };
  if (d.kind === "plan") return { type: "morning.plan", payload: { ...base([owner], ["calls_next", "open"]), ...(await buildPlan(now, s)), url: crmUrl("/tasks") } };
  if (d.kind === "calls") {
    const n = await nextContact(now, s);
    if (!n.contact) return null;
    return { type: "calls.next", payload: { ...base([owner], ["called", "no_answer", "skip", "later", "open"]), ...n } };
  }
  return null;
}

/** called by POST /api/bot/outbox/claim before leasing: what is due now goes into the outbox (only when the events are on) */
export async function produceDue(now: Date): Promise<number> {
  const s = await getOwnerBot();
  if (!s.enabled) return 0;
  const meetings = await meetingsBetween(s, new Date(now.getTime() - 20 * 60_000), new Date(now.getTime() + 3.2 * 3600_000));
  const { from, to } = dayBounds(now, s);
  const tasks = await openTasksBetween(from, new Date(Math.max(to.getTime(), now.getTime() + 3600_000)));
  const people = await getPeople();
  const owner = ownerOf(people);
  let n = 0;
  for (const d of dueAt(now, s, meetings, tasks)) {
    const ev = await eventFor(d, s, now, owner, people);
    if (ev && (await enqueue(ev.type, ev.payload, { key: d.key, dueAt: dueInstant(d, s, now) }))) n++;
  }
  return n;
}

// ── new lead → the owner at once (the group chat keeps its own «Новий лід #N» from the old bot) ──
export async function notifyOwnerNewLead(l: { number: number; name: string; phone: string | null; from: string }, repeatOf?: number, now = new Date()): Promise<boolean> {
  try {
    const s = await getOwnerBot();
    if (!s.enabled) return false;
    const owner = ownerOf(await getPeople());
    const lead = await db.lead.findFirst({ where: { number: repeatOf ?? l.number }, select: { id: true, number: true, name: true, phone: true } });
    const payload: EventPayload = repeatOf
      ? { ...base([owner], ["open"]), lead: lead ? leadObj(lead, s, { phone: true }) : { code: `#${repeatOf}`, url: leadUrl(appUrl(), repeatOf) }, repeatOf, request: { from: l.from, name: l.name, phone: l.phone } }
      : { ...base([owner], ["open"]), lead: { ...(lead ? leadObj(lead, s, { phone: true }) : { code: `#${l.number}`, url: leadUrl(appUrl(), l.number), name: l.name, phone: l.phone }), from: l.from } };
    return !!(await enqueue(repeatOf ? "lead.repeat" : "lead.new", payload, { dueAt: deliverAt(now, s), key: `${repeatOf ? "repeat" : "new"}:${l.number}` }));
  } catch (e) { console.error("bot lead event:", e instanceof Error ? e.message : e); return false; }
}

// ── «Запушити» after КП / Попередньо погоджено / Інвойс / Зустріч проведена (+ task.auto_push) ──
export async function ensurePushTask(leadId: string, stage: string, s?: OwnerBotSettings, at?: Date, force = false): Promise<string | null> {
  const st = s ?? (await getOwnerBot());
  // on only together with the bot events (and its own switch): the existing «Задачі» rules keep working as they are
  if (!st.enabled || !st.push.enabled || (!(stage in st.push.days) && !force)) return null;
  const open = await db.task.findFirst({ where: { leadId, autoKind: PUSH_KIND, status: { not: "DONE" } }, select: { id: true } });
  if (open) return null; // no duplicate while one is open
  const n = st.push.days[stage] ?? 2;
  const from = at ?? new Date();
  const deadline = zonedToUtc(addWorkdays(zoned(from, st.tz).day, n), st.workdayStart, st.tz);
  const r = await createTask(leadId, { title: PUSH_TITLE, deadline, autoKind: PUSH_KIND }, "owner");
  if (!r.ok || !r.result) return null;
  const lead = await db.lead.findUnique({ where: { id: leadId }, select: { id: true, number: true, name: true, phone: true } });
  const people = await getPeople();
  const settings = await getCrmSettings();
  const stageLabel = settings.funnels.flatMap((f) => f.stages).find((x) => x.id === stage)?.label ?? stage;
  await enqueue("task.auto_push", {
    ...base([ownerOf(people)], ["done", "postpone_tomorrow", "open"]), stage: { id: stage, label: stageLabel },
    task: taskObj({ id: r.result.id, title: PUSH_TITLE, deadline, leadId, leadNumber: lead?.number ?? null, leadName: lead?.name ?? null, assignee: null }, st),
    lead: lead ? leadObj(lead, st) : null,
  }, { dueAt: deliverAt(from, st), key: `push:${r.result.id}` });
  return r.result.id;
}
onStageChange(async (_settings, lead, _from, at) => { await ensurePushTask(lead.id, lead.status, undefined, at); });
/** the stage hook for the CRM's own PATCH route (same rule) */
export async function afterCrmStageChange(lead: { id: string; status: string }) {
  try { await ensurePushTask(lead.id, lead.status); } catch (e) { console.error("push task:", e instanceof Error ? e.message : e); }
}
