// Bot API (/api/bot/…): the endpoint registry (→ GET /api/bot/openapi.json) and `serve`, which every route file uses.
// Auth: `Authorization: Bearer <token>` (Settings → Бот); `X-Acting-Telegram-Id` = the person; the CRM applies their rights.
// Answers: { ok:true, … } or { ok:false, error, code }. Changes go through leadOpsServer with by = "bot" (LeadAction «bot»).
import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { db, ensureSchema } from "@/lib/db";
import { canLead, visibleLeadsWhere } from "@/lib/accessServer";
import { getFunnel, resolveStage, type CrmSettings } from "@/lib/crmSettings";
import { recordAction } from "@/lib/leadActionsServer";
import { BOT_FIELDS, addComment, changeStage, completeTask, createTask, logNote, moveTask, noAnswer, setMeeting, updateFields, type OpResult } from "@/lib/leadOpsServer";
import { BotError, bad, conflict, notFound, openapi, maskPhone, timePair, type EndpointDoc, type Json } from "@/lib/botCore";
import { getPeople, resolveActor, systemActor, verifyToken, type Actor } from "@/lib/botAuthServer";
import { ack, claim } from "@/lib/botOutboxServer";
import { nextWorkdayStart, tomorrowSameTime } from "@/lib/ownerBot";
import { saveAnalysis } from "@/lib/callAnalysisServer";
import { getCall } from "@/lib/voiceServer";
import { ANALYSIS_EXAMPLE } from "@/lib/callAnalysis";
import {
  appUrl, buildPlan, crmUrl, dayBounds, getOwnerBot, leadObj, nextContact, produceDue, queueNow, queueObj, skipInQueue, taskObj,
} from "@/lib/ownerBotServer";

export const RATE_PER_MIN = 120;

type Ctx = { req: NextRequest; params: Record<string, string>; body: Record<string, unknown>; query: URLSearchParams; actor: Actor; now: Date; dryRun: boolean; system: boolean };
export type Endpoint = EndpointDoc & { exemptTestMode?: boolean; handler: (c: Ctx) => Promise<Json> };

// ── helpers ──
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
function op<T>(r: OpResult<T>, dryRun: boolean): Json {
  if (!r.ok) throw new BotError(r.status === 404 ? 404 : r.status === 409 ? 409 : 400, r.status === 404 ? "not_found" : r.status === 409 ? "conflict" : "bad_request", r.error);
  return { dryRun, changed: r.changed, ...(r.would ? { would: r.would } : {}), ...(r.result ? { result: r.result as Json } : {}) };
}
const scopeDenied = () => new BotError(403, "scope_denied", "Немає доступу до цього ліда (права CRM). Попросіть доступ у власника.", { area: "leads", areaLabel: "Ліди" });

export function parseRef(ref: string): { number: number } | { id: string } | null {
  const r = decodeURIComponent(ref).trim();
  if (/^#?\d{1,7}$/.test(r)) return { number: Number(r.replace("#", "")) };
  if (/^[a-z0-9]{20,40}$/i.test(r)) return { id: r };
  return null;
}
async function leadFor(c: Ctx, action: "view" | "edit") {
  const p = parseRef(c.params.ref ?? "");
  if (!p) throw bad("Невірне посилання на лід: #123, 123 або id");
  const l = await db.lead.findFirst({ where: "number" in p ? { number: p.number } : { id: p.id } });
  if (!l) throw notFound("Лід не знайдено");
  if (!canLead(c.actor.access, c.actor.settings, l.funnelId, action)) throw scopeDenied();
  return l;
}
async function taskFor(c: Ctx) {
  const id = (c.params.id ?? "").replace(/^T-/i, "");
  const t = await db.task.findUnique({ where: { id }, include: { lead: { select: { id: true, number: true, name: true, funnelId: true } } } });
  if (!t) throw notFound("Задачу не знайдено");
  const mine = !!t.assignee && t.assignee.trim().toLowerCase() === c.actor.person.name.toLowerCase();
  if (!c.actor.access.owner && !mine && !(t.lead && canLead(c.actor.access, c.actor.settings, t.lead.funnelId, "edit"))) throw scopeDenied();
  return t;
}
const who = (c: Ctx) => `через бота: ${c.actor.person.name}`;
const taskOut = async (id: string) => {
  const s = await getOwnerBot();
  const t = await db.task.findUnique({ where: { id }, include: { lead: { select: { number: true, name: true } } } });
  return t ? taskObj({ id: t.id, title: t.title, deadline: t.deadline ?? new Date(0), leadId: t.leadId, leadNumber: t.lead?.number ?? null, leadName: t.lead?.name ?? null, assignee: t.assignee, status: t.status }, s) : null;
};
function stageId(settings: CrmSettings, funnelId: string | null, v: string): string {
  const f = getFunnel(settings, funnelId);
  const k = v.trim().toLowerCase();
  const st = f.stages.find((s) => s.id.toLowerCase() === k) ?? f.stages.find((s) => s.label.trim().toLowerCase() === k);
  if (!st) throw bad(`Немає стадії «${v}» у воронці «${f.name}». Є: ${f.stages.map((s) => s.label).join(", ")}`);
  return st.id;
}
const iso = (v: unknown, what: string) => { const d = new Date(str(v)); if (!str(v) || Number.isNaN(d.getTime())) throw bad(`${what}: потрібен час ISO 8601, напр. 2026-12-18T15:00:00+01:00`); return d; };

async function card(id: string, settings: CrmSettings) {
  const s = await getOwnerBot();
  const l = await db.lead.findUnique({ where: { id }, include: {
    activities: { where: { type: "NOTE" }, orderBy: { createdAt: "desc" }, take: 10, select: { content: true, createdAt: true } },
    tasks: { where: { status: { not: "DONE" } }, orderBy: { deadline: "asc" }, select: { id: true, title: true, deadline: true, status: true, assignee: true } },
  } });
  if (!l) throw notFound("Лід не знайдено");
  const { stage, funnel } = resolveStage(settings, l);
  const fields = Object.fromEntries(BOT_FIELDS.map((k) => [k, k === "phone" ? maskPhone(l.phone) : ((l as Record<string, unknown>)[k] ?? null)]));
  return {
    lead: { ...leadObj(l, s), funnel: funnel.name, stage: { id: stage.id, label: stage.label, kind: stage.kind } },
    stages: funnel.stages.map((x) => ({ id: x.id, label: x.label, kind: x.kind })),
    fields, editableFields: [...BOT_FIELDS],
    comments: l.activities.map((a) => ({ text: a.content, ...timePair("at", a.createdAt, s.tz) })),
    tasks: l.tasks.map((t) => taskObj({ id: t.id, title: t.title, deadline: t.deadline ?? new Date(0), leadId: l.id, leadNumber: l.number, leadName: l.name, assignee: t.assignee, status: t.status }, s)),
    meeting: l.kpAt ? { ...timePair("at", l.kpAt, s.tz), url: crmUrl(`/leads/${l.number}`) } : null,
    agreedCall: l.calendarAt ? { ...timePair("at", l.calendarAt, s.tz), what: l.calendarStatus } : null,
    ...timePair("createdAt", l.createdAt, s.tz),
  };
}
async function afterCall(c: Ctx, leadId: string, until: Date) {
  await skipInQueue(leadId, until);
  return nextContact(c.now, await getOwnerBot());
}

// ── schemas (OpenAPI fragments) ──
const S = { str: { type: "string" }, bool: { type: "boolean" }, iso: { type: "string", format: "date-time" } };
const obj = (props: Json, required: string[] = []) => ({ type: "object", properties: props, ...(required.length ? { required } : {}) });
const DRY = { dryRun: { type: "boolean", description: "true — повернути, що зміниться, нічого не записуючи" } };

// ── the registry ──
export const REGISTRY: Endpoint[] = [
  { method: "GET", path: "/api/bot/users", summary: "Люди, привʼязані до бота (telegramId) і їхні ролі", acting: "optional", exemptTestMode: true,
    handler: async () => {
      const people = await getPeople();
      const users = await db.user.findMany({ where: { active: true }, select: { id: true, name: true } });
      return { users: people.map((p) => ({ code: `U-${p.userId ?? p.telegramId}`, url: crmUrl("/settings"), name: p.name, role: p.role, telegramId: p.telegramId, crmUser: p.userId ? (users.find((u) => u.id === p.userId)?.name ?? (p.userId === "owner" ? "Власник" : null)) : null })) };
    } },

  // outbox
  { method: "POST", path: "/api/bot/outbox/claim", summary: "Забрати події (оренда 2 хв). Кликати щохвилини.", acting: "optional", exemptTestMode: true, query: { limit: { type: "integer", minimum: 1, maximum: 200, default: 50 } },
    description: "Події, час яких настав (нагадування, план, перший дзвінок), CRM створює саме тут. Відповідь: { leaseSeconds, events:[{ id:\"evt_…\", type, dueAt, attempt, data }] }.",
    handler: async (c) => claim(Number(c.query.get("limit") ?? 50), c.now, { produce: produceDue, url: crmUrl }) },
  { method: "POST", path: "/api/bot/outbox/ack", summary: "Підтвердити доставку: { ids } або { results:[{ id, ok, error? }] }", acting: "optional", exemptTestMode: true,
    body: obj({ ids: { type: "array", items: S.str }, results: { type: "array", items: obj({ id: S.str, ok: S.bool, error: S.str }, ["id"]) } }),
    errors: { 400: "Порожнє підтвердження / забагато подій" },
    handler: async (c) => ack(c.body, c.now) },

  // button actions
  { method: "POST", path: "/api/bot/tasks/[id]/done", summary: "Кнопка done: задачу виконано", acting: "required", errors: { 404: "Немає задачі", 409: "Задачу вже виконано" },
    handler: async (c) => {
      const t = await taskFor(c);
      if (t.status === "DONE") throw conflict("Задачу вже виконано", { task: await taskOut(t.id) });
      op(await completeTask(t.id, "bot"), false);
      if (t.leadId) await logNote(t.leadId, `Задачу «${t.title}» виконано (${who(c)})`);
      return { task: await taskOut(t.id) };
    } },
  { method: "POST", path: "/api/bot/tasks/[id]/postpone", summary: "Кнопка postpone_tomorrow: перенести (за замовчуванням — завтра на той самий час)", acting: "required",
    body: obj({ to: { ...S.iso, description: "необовʼязково: новий час" } }), errors: { 404: "Немає задачі", 409: "Задачу вже виконано" },
    handler: async (c) => {
      const t = await taskFor(c);
      if (t.status === "DONE") throw conflict("Задачу вже виконано — переносити нічого");
      const s = await getOwnerBot();
      const to = c.body.to ? iso(c.body.to, "to") : t.deadline ? tomorrowSameTime(t.deadline, s) : nextWorkdayStart(c.now, s);
      op(await moveTask(t.id, to, "bot"), false);
      return { task: await taskOut(t.id) };
    } },
  { method: "POST", path: "/api/bot/meetings/[ref]/remembered", summary: "Кнопка remembered (за 2 год): «памʼятаю»", acting: "required", errors: { 404: "Немає ліда або зустрічі" },
    handler: async (c) => { const l = await leadFor(c, "edit"); if (!l.kpAt) throw notFound("У ліда немає зустрічі"); await logNote(l.id, `Памʼятає про зустріч (${who(c)})`); await recordAction(l.id, "comment", "bot"); return { lead: leadObj(l, await getOwnerBot()) }; } },
  { method: "POST", path: "/api/bot/meetings/[ref]/inprogress", summary: "Кнопка meeting_inprogress: «я на зустрічі»", acting: "required", errors: { 404: "Немає ліда або зустрічі" },
    handler: async (c) => { const l = await leadFor(c, "edit"); if (!l.kpAt) throw notFound("У ліда немає зустрічі"); await logNote(l.id, `На зустрічі (${who(c)})`); await recordAction(l.id, "comment", "bot"); return { lead: leadObj(l, await getOwnerBot()) }; } },
  { method: "POST", path: "/api/bot/meetings/[ref]/held", summary: "Кнопка meeting_held: стадія «Зустріч проведена» (+ «Запушити», якщо ввімкнено)", acting: "required", errors: { 404: "Немає ліда або зустрічі", 409: "Уже «Зустріч проведена»" },
    handler: async (c) => {
      const l = await leadFor(c, "edit");
      if (!l.kpAt) throw notFound("У ліда немає зустрічі");
      if (l.status === "MEETING_DONE") throw conflict("Лід уже на стадії «Зустріч проведена»");
      const r = op(await changeStage(l.id, stageId(c.actor.settings, l.funnelId, "MEETING_DONE"), "bot", { at: c.now }), false);
      await logNote(l.id, `Зустріч проведена (${who(c)})`);
      return { ...r, lead: leadObj({ ...l, status: "MEETING_DONE" }, await getOwnerBot(), { settings: c.actor.settings }) };
    } },
  { method: "POST", path: "/api/bot/meetings/[ref]/reschedule", summary: "Кнопка meeting_reschedule: перенести на { to }", acting: "required", body: obj({ to: S.iso }, ["to"]), errors: { 400: "Немає або невірний to", 404: "Немає ліда або зустрічі" },
    handler: async (c) => {
      const l = await leadFor(c, "edit");
      if (!l.kpAt) throw notFound("У ліда немає зустрічі");
      const to = iso(c.body.to, "to");
      const r = op(await setMeeting(l.id, to, "bot"), false);
      return { ...r, meeting: { ...timePair("at", to, (await getOwnerBot()).tz), url: crmUrl(`/leads/${l.number}`) } };
    } },
  { method: "POST", path: "/api/bot/meetings/[ref]/missed", summary: "Кнопка meeting_missed: зустріч не відбулась → задача «Передзвонити» на наступний робочий день", acting: "required", errors: { 404: "Немає ліда", 409: "«Передзвонити» вже створено" },
    handler: async (c) => {
      const l = await leadFor(c, "edit");
      const open = await db.task.findFirst({ where: { leadId: l.id, autoKind: "missed", status: { not: "DONE" } }, select: { id: true } });
      if (open) throw conflict("Задача «Передзвонити» вже є", { task: await taskOut(open.id) });
      await logNote(l.id, `Зустріч не відбулась (${who(c)})`);
      const r = await createTask(l.id, { title: "Передзвонити", deadline: nextWorkdayStart(c.now, await getOwnerBot()), autoKind: "missed" }, "bot");
      op(r, false);
      return { task: r.ok && r.result ? await taskOut(r.result.id) : null };
    } },
  { method: "POST", path: "/api/bot/leads/[ref]/touch", summary: "Кнопки called / no_answer. no_answer на «Кваліфікація» / «Зустріч проведена» — касання; 3-тє → НДЗ. Повертає наступний контакт.", acting: "required",
    body: obj({ result: { type: "string", enum: ["called", "no_answer"] } }, ["result"]), errors: { 400: "result: called | no_answer", 404: "Немає ліда" },
    handler: async (c) => {
      const l = await leadFor(c, "edit");
      const res = str(c.body.result);
      let out: Json = {};
      if (res === "called") {
        await db.activity.create({ data: { leadId: l.id, type: "CALL", content: `Подзвонив (${who(c)})` } });
        await db.lead.update({ where: { id: l.id }, data: { lastContact: c.now } });
        await recordAction(l.id, "touch", "bot");
      } else if (res === "no_answer") out = op(await noAnswer(l.id, "bot"), false);
      else throw bad("result: called | no_answer");
      return { ...out, next: await afterCall(c, l.id, dayBounds(c.now, await getOwnerBot()).to) };
    } },
  { method: "POST", path: "/api/bot/calls/next", summary: "Наступний контакт черги; з { leadId, action: skip | later } — спершу відкласти цей (skip — до кінця дня, later — на 2 год)", acting: "required",
    body: obj({ leadId: S.str, action: { type: "string", enum: ["skip", "later"] } }),
    handler: async (c) => {
      const s = await getOwnerBot();
      const id = str(c.body.leadId), action = str(c.body.action);
      if (id) {
        if (action !== "skip" && action !== "later") throw bad("action: skip | later");
        c.params.ref = id; const l = await leadFor(c, "view");
        return { next: await afterCall(c, l.id, action === "later" ? new Date(c.now.getTime() + 2 * 3600_000) : dayBounds(c.now, s).to) };
      }
      return { next: await nextContact(c.now, s) };
    } },

  // reading
  { method: "GET", path: "/api/bot/calls/queue", summary: "Черга дзвінків на сьогодні (порядок власника)", acting: "required",
    handler: async (c) => { const s = await getOwnerBot(); return { timeZone: s.tz, queue: (await queueNow(c.now, s, c.actor.settings)).map((e) => queueObj(e, s)) }; } },
  { method: "GET", path: "/api/bot/plan", summary: "Ранковий план: зустрічі, задачі, черга, «Передоплата отримана» довше N днів", acting: "required",
    handler: async (c) => buildPlan(c.now, await getOwnerBot()) },
  { method: "GET", path: "/api/bot/leads", summary: "Пошук ліда: #N, телефон (≥ 5 цифр), імʼя / проєкт / Instagram / Telegram / email", acting: "required", query: { q: S.str },
    handler: async (c) => {
      const q = str(c.query.get("q"));
      if (!q) throw bad("q: що шукати");
      const digits = q.replace(/\D/g, "");
      const where: Prisma.LeadWhereInput = /^#?\d{1,7}$/.test(q) && digits.length < 5 ? { number: Number(digits) }
        : digits.length >= 5 && /^[+\d\s()-]+$/.test(q) ? { phone: { contains: digits.slice(-9) } }
        : { OR: [{ name: { contains: q, mode: "insensitive" } }, { projectName: { contains: q, mode: "insensitive" } }, { instagram: { contains: q.replace(/^@/, ""), mode: "insensitive" } }, { telegram: { contains: q.replace(/^@/, ""), mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] };
      const vis = visibleLeadsWhere(c.actor.access, c.actor.settings);
      const rows = await db.lead.findMany({ where: vis ? { AND: [where, vis] } : where, take: 20, orderBy: { number: "desc" }, select: { id: true, number: true, name: true, phone: true, status: true, funnelId: true, closeReason: true, projectName: true } });
      const s = await getOwnerBot();
      return { leads: rows.map((r) => ({ ...leadObj(r, s, { settings: c.actor.settings }), projectName: r.projectName })) };
    } },
  { method: "GET", path: "/api/bot/leads/[ref]", summary: "Картка ліда: поля, стадія, коментарі, задачі, зустріч", acting: "required", errors: { 404: "Немає ліда" },
    handler: async (c) => card((await leadFor(c, "view")).id, c.actor.settings) },
  { method: "PATCH", path: "/api/bot/leads/[ref]", summary: "Поля картки (без видалення); dryRun=true — що зміниться", acting: "required",
    description: `Поля: ${BOT_FIELDS.join(", ")}. Порожній рядок очищає поле. amount — число; currency — EUR / USD / UAH.`,
    body: obj({ fields: { type: "object", additionalProperties: true }, ...DRY }, ["fields"]), errors: { 400: "Поле не можна змінювати / невірне значення", 404: "Немає ліда" },
    handler: async (c) => {
      const l = await leadFor(c, "edit");
      if (!c.body.fields || typeof c.body.fields !== "object") throw bad("Потрібно fields: { … }");
      return op(await updateFields(l.id, c.body.fields as Record<string, unknown>, "bot", { dryRun: c.dryRun }), c.dryRun);
    } },
  { method: "POST", path: "/api/bot/leads/[ref]/comments", summary: "Коментар у стрічку ліда", acting: "required", body: obj({ text: S.str, ...DRY }, ["text"]), errors: { 400: "Порожній коментар", 404: "Немає ліда" },
    handler: async (c) => op(await addComment((await leadFor(c, "edit")).id, `${str(c.body.text)}${str(c.body.text) ? `\n— ${who(c)}` : ""}`, "bot", { dryRun: c.dryRun }), c.dryRun) },
  { method: "POST", path: "/api/bot/leads/[ref]/stage", summary: "Змінити стадію (id або точна назва стадії воронки ліда)", acting: "required", body: obj({ stage: S.str, ...DRY }, ["stage"]), errors: { 400: "Немає такої стадії", 404: "Немає ліда" },
    handler: async (c) => { const l = await leadFor(c, "edit"); return op(await changeStage(l.id, stageId(c.actor.settings, l.funnelId, str(c.body.stage)), "bot", { dryRun: c.dryRun, at: c.now }), c.dryRun); } },
  { method: "POST", path: "/api/bot/leads/[ref]/tasks", summary: "Створити задачу ліда", acting: "required", body: obj({ title: S.str, dueAt: S.iso, ...DRY }, ["title"]), errors: { 400: "Немає назви / невірний час", 404: "Немає ліда" },
    handler: async (c) => { const l = await leadFor(c, "edit"); return op(await createTask(l.id, { title: str(c.body.title), deadline: c.body.dueAt ? iso(c.body.dueAt, "dueAt") : null }, "bot", { dryRun: c.dryRun }), c.dryRun); } },
  // conversations (call transcripts) → the AI analysis
  { method: "GET", path: "/api/bot/conversations/[id]", summary: "Транскрипт розмови (те саме, що в події transcript.ready)", acting: "optional", errors: { 404: "Немає розмови" },
    handler: async (c) => {
      const call = await getCall(str(c.params.id));
      if (!call) throw notFound("Розмову не знайдено");
      const l = await db.lead.findUnique({ where: { id: call.leadId } });
      if (!l || !canLead(c.actor.access, c.actor.settings, l.funnelId, "view")) throw scopeDenied();
      return { call: { id: call.id, status: call.status, durationSec: call.durationSec, language: call.language, segments: call.segments ?? [], text: call.text ?? "" }, lead: leadObj(l, await getOwnerBot()) };
    } },
  { method: "POST", path: "/api/bot/conversations/[id]/analysis", summary: "Відповідь на transcript.ready: AI-розбір розмови (у лід НЕ пишеться — власник підтверджує в картці)", acting: "optional",
    description: `Поля (усі необовʼязкові, хоча б одне): summary (5–7 речень), needs[], niche, siteType, pages[{ name, blocks[] }], languages[] (uk/en/pl/ru), budget, deadline, objections[], competitors[] (назви або посилання), nextStep, kpDraft{ problem, solution, structure, timeline, price («від …» з цін сайту), paymentStages (як в оферті) }. Нічого не вигадувати: лише те, що є в транскрипті. Повтор замінює пропозиції; рішення власника по полях зберігаються. Приклад: ${JSON.stringify(ANALYSIS_EXAMPLE)}`,
    body: obj({ summary: S.str, needs: { type: "array", items: S.str }, niche: S.str, siteType: S.str,
      pages: { type: "array", items: obj({ name: S.str, blocks: { type: "array", items: S.str } }, ["name"]) }, languages: { type: "array", items: S.str },
      budget: S.str, deadline: S.str, objections: { type: "array", items: S.str }, competitors: { type: "array", items: S.str }, nextStep: S.str,
      kpDraft: obj({ problem: S.str, solution: S.str, structure: S.str, timeline: S.str, price: S.str, paymentStages: S.str }) }),
    errors: { 400: "Жодного поля / невірний формат", 404: "Немає розмови", 409: "Транскрипт ще не готовий" },
    handler: async (c) => {
      const call = await getCall(str(c.params.id));
      if (!call) throw notFound("Розмову не знайдено");
      const l = await db.lead.findUnique({ where: { id: call.leadId }, select: { funnelId: true } });
      if (!l || !canLead(c.actor.access, c.actor.settings, l.funnelId, "edit")) throw scopeDenied();
      if (c.dryRun) return { dryRun: true, changed: false };
      const r = await saveAnalysis(call.id, c.body, c.now);
      if (r.status !== 200) { const m = String(r.error); throw r.status === 404 ? notFound(m) : r.status === 409 ? conflict(m) : bad(m); }
      return { analysis: { id: r.id, fields: r.fields, warnings: r.warnings, replaced: r.replaced }, next: "Власник підтверджує поля в картці ліда → «Розмови» → «Пропозиції AI»" };
    } },
  { method: "PUT", path: "/api/bot/leads/[ref]/meeting", summary: "Призначити або перенести зустріч (без скасування)", acting: "required", body: obj({ at: S.iso, ...DRY }, ["at"]), errors: { 400: "Невірний час", 404: "Немає ліда" },
    handler: async (c) => { const l = await leadFor(c, "edit"); return op(await setMeeting(l.id, iso(c.body.at, "at"), "bot", { dryRun: c.dryRun }), c.dryRun); } },
];

export const openapiDoc = (server = appUrl() || "http://localhost:3000") => openapi(
  [{ method: "GET", path: "/api/bot/openapi.json", summary: "Цей документ (OpenAPI 3.1)", acting: "none" }, ...REGISTRY], server);

// ── rate limit (DB counter shared by all instances) ──
let rateReady: Promise<unknown> | null = null;
async function rateOk(now: Date, limit = RATE_PER_MIN): Promise<boolean> {
  rateReady ??= db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "BotApiRate" ("bucket" TEXT PRIMARY KEY, "n" INTEGER NOT NULL DEFAULT 0)`).catch((e) => { rateReady = null; throw e; });
  await rateReady;
  const bucket = now.toISOString().slice(0, 16);
  const r = await db.$queryRaw<{ n: number }[]>`INSERT INTO "BotApiRate" ("bucket","n") VALUES (${bucket}, 1) ON CONFLICT ("bucket") DO UPDATE SET "n" = "BotApiRate"."n" + 1 RETURNING "n"`;
  if (now.getUTCSeconds() < 2) await db.$executeRaw`DELETE FROM "BotApiRate" WHERE "bucket" < ${new Date(now.getTime() - 3600_000).toISOString().slice(0, 16)}`;
  return (r[0]?.n ?? 0) <= limit;
}

// ── idempotency (Idempotency-Key on POST / PATCH / PUT → the same answer again) ──
let idemReady: Promise<unknown> | null = null;
function ensureIdem() {
  idemReady ??= db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "BotIdem" ("key" TEXT PRIMARY KEY, "status" INTEGER NOT NULL, "body" JSONB NOT NULL, "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`).catch((e) => { idemReady = null; throw e; });
  return idemReady;
}

const fail = (e: BotError) => NextResponse.json({ ok: false, error: e.message, code: e.code, ...e.extra }, { status: e.status });

/** the route handler of one registry entry */
export function serve(method: Endpoint["method"], path: string) {
  const e = REGISTRY.find((x) => x.method === method && x.path === path);
  if (!e) throw new Error(`bot endpoint not in the registry: ${method} ${path}`);
  return async (req: NextRequest, ctx?: { params?: Promise<Record<string, string>> }) => {
    const now = new Date();
    try {
      await ensureSchema();
      if (!(await verifyToken(req.headers.get("authorization")))) throw new BotError(401, "unauthorized", "Невірний токен");
      if (!(await rateOk(now))) return NextResponse.json({ ok: false, error: "Забагато запитів — спробуйте за хвилину", code: "rate_limited" }, { status: 429, headers: { "Retry-After": "60" } });
      const acting = await resolveActor(req.headers.get("x-acting-telegram-id"), e.acting === "required", { exemptTestMode: e.exemptTestMode });
      const actor = acting ?? (await systemActor());
      const body = method === "GET" ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>) ?? {};
      const query = req.nextUrl.searchParams;
      const params = { ...((await ctx?.params) ?? {}) };
      const idem = method !== "GET" ? (req.headers.get("idempotency-key") ?? "").trim() : "";
      if (idem && !/^[\w.:-]{1,200}$/.test(idem)) throw bad("Невірний Idempotency-Key");
      const key = idem ? `${actor.person.telegramId}:${method}:${req.nextUrl.pathname}:${idem}` : "";
      if (key) {
        await ensureIdem();
        const hit = (await db.$queryRaw<{ status: number; body: Json }[]>`SELECT "status","body" FROM "BotIdem" WHERE "key" = ${key}`)[0];
        if (hit) return NextResponse.json({ ...hit.body, replayed: true }, { status: hit.status });
      }
      const dryRun = query.get("dryRun") === "true" || body.dryRun === true;
      const out = { ok: true, ...(await e.handler({ req, params, body, query, actor, now, dryRun, system: !acting })) };
      if (key && !dryRun) await db.$executeRaw`INSERT INTO "BotIdem" ("key","status","body") VALUES (${key}, 200, ${JSON.stringify(out)}::jsonb) ON CONFLICT ("key") DO NOTHING`;
      return NextResponse.json(out);
    } catch (err) {
      if (err instanceof BotError) return fail(err);
      console.error("bot api:", err instanceof Error ? err.message : err);
      return fail(new BotError(400, "bad_request", err instanceof Error ? err.message.slice(0, 300) : "Помилка"));
    }
  };
}

/** GET /api/bot/openapi.json — needs the token, nothing else */
export async function serveOpenapi(req: NextRequest) {
  try {
    await ensureSchema();
    if (!(await verifyToken(req.headers.get("authorization")))) throw new BotError(401, "unauthorized", "Невірний токен");
    return NextResponse.json(openapiDoc());
  } catch (err) { return err instanceof BotError ? fail(err) : fail(new BotError(400, "bad_request", "Помилка")); }
}

