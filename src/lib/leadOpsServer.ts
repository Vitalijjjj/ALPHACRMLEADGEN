// Lead operations outside the web UI (the owner's Telegram bot, the Bot API for the AI bot) — the SAME logic the CRM
// routes use: stage history (logStatusChange), stage auto tasks (syncStageTasks), LeadAction, TASK_* activities, touches.
// `by` = who did it: "owner" (the owner in Telegram) or "bot" («AI-бот» via the Bot API). Every change writes a LeadAction.
// Shared by feature/night-1217-owner-bot and feature/night-1217-bot-api (identical file in both branches).
import { writeAudit } from "@/lib/auditLogServer";
import type { Prisma } from "@prisma/client";
import { db, ensureSchema } from "@/lib/db";
import { getCrmSettings } from "@/lib/crmSettingsServer";
import { getFunnel, type CrmSettings } from "@/lib/crmSettings";
import { logStatusChange } from "@/lib/stageFlowServer";
import { syncMeetingTasks, syncStageTasks } from "@/lib/taskAutomationServer";
import { recordAction } from "@/lib/leadActionsServer";
import { TOUCH_KEY, TOUCH_MAX, TOUCH_STAGES, touchesOf } from "@/lib/touches";

export type By = "owner" | "bot";
export const BY_LABEL: Record<By, string> = { owner: "власник у Telegram", bot: "AI-бот" };
const LOSS = new Set(["LOST"]);

export type OpResult<T = unknown> = { ok: true; changed: boolean; result?: T; would?: string[] } | { ok: false; error: string; status?: number };

export function stageOf(settings: CrmSettings, funnelId: string | null, status: string) {
  return getFunnel(settings, funnelId).stages.find((s) => s.id === status) ?? null;
}

/** move a lead to a stage of its funnel; dryRun returns what would change */
export async function changeStage(leadId: string, status: string, by: By, opts: { dryRun?: boolean; closeReason?: string; at?: Date } = {}): Promise<OpResult<{ from: string; to: string }>> {
  await ensureSchema();
  const settings = await getCrmSettings();
  const lead = await db.lead.findUnique({ where: { id: leadId } });
  if (!lead) return { ok: false, error: "Лід не знайдено", status: 404 };
  const st = stageOf(settings, lead.funnelId, status);
  if (!st) return { ok: false, error: `Немає стадії «${status}» у воронці ліда`, status: 400 };
  if (lead.status === status) return { ok: true, changed: false, result: { from: lead.status, to: status } };
  const closing = st.kind === "win" || st.kind === "loss" || LOSS.has(status);
  if (getFunnel(settings, lead.funnelId).payments && st.kind === "win") return { ok: false, error: "Проєкт завершується в CRM (потрібні посилання на кейс і оплати)", status: 400 };
  const would = [`Стадія: ${stageOf(settings, lead.funnelId, lead.status)?.label ?? lead.status} → ${st.label}`];
  if (opts.dryRun) return { ok: true, changed: true, would, result: { from: lead.status, to: status } };
  const data: Prisma.LeadUpdateInput = { status, closedAt: closing ? new Date() : null };
  if (!closing) data.closeReason = null;
  else if (opts.closeReason) data.closeReason = opts.closeReason;
  const updated = await db.lead.update({ where: { id: leadId }, data });
  await logStatusChange(db, settings, { id: leadId, status: lead.status, funnelId: updated.funnelId }, status);
  await syncStageTasks(db, settings, updated);
  await recordAction(leadId, "stage", by);
  await writeAudit({ actor: by === "bot" ? "AI-бот" : "Власник (Telegram)", entity: "lead", entityId: leadId, leadId, action: "update", summary: "Угоду змінено",
    changes: [{ label: "Стадія", from: stageOf(settings, lead.funnelId, lead.status)?.label ?? lead.status, to: st.label }] });
  await afterStageChange(settings, updated, lead.status, opts.at);
  return { ok: true, changed: true, would, result: { from: lead.status, to: status } };
}

/** hook for side effects of a stage change (block 11: the «Запушити» task); replaced at startup by the bot module */
let stageHook: ((settings: CrmSettings, lead: { id: string; status: string; funnelId: string | null }, from: string, at?: Date) => Promise<void>) | null = null;
export function onStageChange(fn: typeof stageHook) { stageHook = fn; }
async function afterStageChange(settings: CrmSettings, lead: { id: string; status: string; funnelId: string | null }, from: string, at?: Date) {
  if (stageHook) await stageHook(settings, lead, from, at).catch((e) => console.error("stage hook:", e instanceof Error ? e.message : e));
  // the КП stage (bot / Telegram changes too) → the КП presentation; a dynamic import keeps the bot module free of the КП code
  await import("@/lib/kpServer").then((m) => m.afterKpStage(lead)).catch((e) => console.error("kp hook:", e instanceof Error ? e.message : e));
}

export async function addComment(leadId: string, text: string, by: By, opts: { dryRun?: boolean } = {}): Promise<OpResult<{ id: string }>> {
  const t = text.trim();
  if (!t) return { ok: false, error: "Порожній коментар", status: 400 };
  const lead = await db.lead.findUnique({ where: { id: leadId }, select: { id: true } });
  if (!lead) return { ok: false, error: "Лід не знайдено", status: 404 };
  if (opts.dryRun) return { ok: true, changed: true, would: [`Коментар: ${t.slice(0, 200)}`] };
  const a = await db.activity.create({ data: { leadId, type: "NOTE", content: t } });
  await recordAction(leadId, "comment", by);
  return { ok: true, changed: true, result: { id: a.id } };
}

/** a system note in the lead history (what the bot did) — not a LeadAction by itself */
export async function logNote(leadId: string, text: string) {
  await db.activity.create({ data: { leadId, type: "NOTE", content: text } });
}

export async function createTask(leadId: string, t: { title: string; deadline?: Date | null; description?: string | null; autoKind?: string | null }, by: By, opts: { dryRun?: boolean } = {}): Promise<OpResult<{ id: string }>> {
  if (!t.title.trim()) return { ok: false, error: "Немає назви задачі", status: 400 };
  if (t.deadline && Number.isNaN(t.deadline.getTime())) return { ok: false, error: "Невірний час задачі", status: 400 };
  const lead = await db.lead.findUnique({ where: { id: leadId }, select: { id: true } });
  if (!lead) return { ok: false, error: "Лід не знайдено", status: 404 };
  if (opts.dryRun) return { ok: true, changed: true, would: [`Задача: ${t.title.trim()}${t.deadline ? ` · ${t.deadline.toISOString()}` : ""}`] };
  const task = await db.task.create({ data: { title: t.title.trim(), description: t.description || null, deadline: t.deadline ?? null, leadId, autoKind: t.autoKind ?? null } });
  await db.activity.create({ data: { leadId, type: "TASK_CREATED", content: `Задача створена: ${task.title}` } });
  await recordAction(leadId, "task", by);
  return { ok: true, changed: true, result: { id: task.id } };
}

export async function completeTask(taskId: string, by: By): Promise<OpResult> {
  const t = await db.task.findUnique({ where: { id: taskId } });
  if (!t) return { ok: false, error: "Задачу не знайдено", status: 404 };
  if (t.status === "DONE") return { ok: true, changed: false };
  await db.task.update({ where: { id: taskId }, data: { status: "DONE", completedAt: new Date() } });
  if (t.leadId) {
    await db.activity.create({ data: { leadId: t.leadId, type: "TASK_DONE", content: `Задача виконана: ${t.title}` } });
    await recordAction(t.leadId, "task", by);
  }
  return { ok: true, changed: true };
}

export async function moveTask(taskId: string, deadline: Date, by: By): Promise<OpResult> {
  const t = await db.task.findUnique({ where: { id: taskId } });
  if (!t) return { ok: false, error: "Задачу не знайдено", status: 404 };
  await db.task.update({ where: { id: taskId }, data: { deadline } });
  if (t.leadId) {
    await logNote(t.leadId, `Задачу «${t.title}» перенесено (${BY_LABEL[by]})`);
    await recordAction(t.leadId, "task", by);
  }
  return { ok: true, changed: true };
}

/** the meeting of a lead = «Дата і час КП» (Lead.kpAt, a real instant); null removes it */
export async function setMeeting(leadId: string, at: Date | null, by: By, opts: { dryRun?: boolean } = {}): Promise<OpResult<{ at: string | null }>> {
  if (at && Number.isNaN(at.getTime())) return { ok: false, error: "Невірний час зустрічі", status: 400 };
  const lead = await db.lead.findUnique({ where: { id: leadId }, select: { id: true, kpAt: true } });
  if (!lead) return { ok: false, error: "Лід не знайдено", status: 404 };
  if ((lead.kpAt?.getTime() ?? null) === (at?.getTime() ?? null)) return { ok: true, changed: false, result: { at: at?.toISOString() ?? null } };
  if (opts.dryRun) return { ok: true, changed: true, would: [`Зустріч: ${lead.kpAt?.toISOString() ?? "—"} → ${at?.toISOString() ?? "—"}`] };
  await db.lead.update({ where: { id: leadId }, data: { kpAt: at } });
  await syncMeetingTasks(db, leadId, at);
  await logNote(leadId, at ? `Зустріч ${lead.kpAt ? "перенесено" : "призначено"} (${BY_LABEL[by]})` : `Зустріч скасовано (${BY_LABEL[by]})`);
  await recordAction(leadId, "task", by);
  return { ok: true, changed: true, result: { at: at?.toISOString() ?? null } };
}

/** «Не відповів»: on Кваліфікація / Зустріч проведена — a touch (the 3rd moves the lead to НДЗ); elsewhere — a call note */
export async function noAnswer(leadId: string, by: By): Promise<OpResult<{ touches: number; ndz: boolean }>> {
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id: leadId }, select: { id: true, status: true, customFields: true } });
  if (!lead) return { ok: false, error: "Лід не знайдено", status: 404 };
  const stageLabel = TOUCH_STAGES[lead.status];
  if (!stageLabel) {
    await db.activity.create({ data: { leadId, type: "CALL", content: `Не відповів (${BY_LABEL[by]})` } });
    await db.lead.update({ where: { id: leadId }, data: { lastContact: new Date() } });
    await recordAction(leadId, "touch", by);
    return { ok: true, changed: true, result: { touches: 0, ndz: false } };
  }
  const at = touchesOf(lead);
  if (at.length < TOUCH_MAX) at.push(new Date().toISOString());
  const fields = { ...((lead.customFields as Record<string, unknown>) ?? {}), [TOUCH_KEY]: { stage: lead.status, at } };
  await db.$transaction([
    db.lead.update({ where: { id: leadId }, data: { customFields: fields as Prisma.InputJsonObject, lastContact: new Date() } }),
    db.activity.create({ data: { leadId, type: "CALL", content: `Касання ${at.length}/${TOUCH_MAX} — не відповів («${stageLabel}»)` } }),
  ]);
  await recordAction(leadId, "touch", by);
  let ndz = false;
  if (at.length >= TOUCH_MAX) { const r = await changeStage(leadId, "MISSED_CALL", by); ndz = r.ok && r.changed; }
  return { ok: true, changed: true, result: { touches: at.length, ndz } };
}

/** update plain card fields (whitelist); dryRun lists the changes */
export const BOT_FIELDS = ["name", "projectName", "phone", "email", "telegram", "instagram", "niche", "geo", "service", "budget", "siteWhen", "amount", "currency", "messenger", "siteStructure", "languages", "paymentSystem", "projectDeadline", "caseUrl"] as const;
export async function updateFields(leadId: string, patch: Record<string, unknown>, by: By, opts: { dryRun?: boolean } = {}): Promise<OpResult<{ fields: string[] }>> {
  const lead = await db.lead.findUnique({ where: { id: leadId } });
  if (!lead) return { ok: false, error: "Лід не знайдено", status: 404 };
  const data: Record<string, unknown> = {};
  const would: string[] = [];
  for (const [k, v] of Object.entries(patch)) {
    if (!(BOT_FIELDS as readonly string[]).includes(k)) return { ok: false, error: `Поле «${k}» змінювати не можна`, status: 400 };
    let val: unknown = v === "" ? null : v;
    if (k === "amount") { val = v == null || v === "" ? null : Number(String(v).replace(/\s/g, "").replace(",", ".")); if (val !== null && !Number.isFinite(val as number)) return { ok: false, error: "Сума має бути числом", status: 400 }; }
    else if (val !== null && typeof val !== "string") return { ok: false, error: `Поле «${k}» — текст`, status: 400 };
    if (k === "currency" && val !== null && !["EUR", "USD", "UAH"].includes(String(val))) return { ok: false, error: "Валюта: EUR / USD / UAH", status: 400 };
    const cur = (lead as Record<string, unknown>)[k];
    if ((cur ?? null) === (val ?? null)) continue;
    data[k] = val;
    would.push(`${k}: ${cur ?? "—"} → ${val ?? "—"}`);
  }
  if (!would.length) return { ok: true, changed: false, result: { fields: [] } };
  if (opts.dryRun) return { ok: true, changed: true, would, result: { fields: Object.keys(data) } };
  await db.lead.update({ where: { id: leadId }, data });
  await logNote(leadId, `Змінено поля (${BY_LABEL[by]}): ${Object.keys(data).join(", ")}`);
  await recordAction(leadId, data.amount !== undefined ? "amount" : "comment", by);
  return { ok: true, changed: true, result: { fields: Object.keys(data) } };
}
