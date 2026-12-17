// The owner's Telegram bot — server part: settings, the tick (/api/bot/tick), the webhook (/api/bot/telegram),
// the new-lead message and the «Запушити» auto task. Lazy tables (CREATE TABLE IF NOT EXISTS, nothing on existing tables):
//   BotSent (key PK) — every reminder / plan sent once (the tick is idempotent);
//   BotTaskMute (taskId PK) — tasks that get NO reminders (scripts/bot-mute-open-tasks.ts marks the open ones at the start);
//   BotQueueSkip (leadId PK, until) — «Пропустити» / «Пізніше» in the one-by-one call mode.
// Telegram: the same bot as «Новий лід #N» (TELEGRAM_BOT_TOKEN); only the owner's chat; tests swap the transport.
import { createHmac, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { getCrmSettings } from "@/lib/crmSettingsServer";
import { resolveStage, type CrmSettings } from "@/lib/crmSettings";
import { lastActionsFor, recordAction } from "@/lib/leadActionsServer";
import { callQueue, stalePrepayments, type QueueLead } from "@/lib/callQueue";
import { addWorkdays, zoned, zonedToUtc } from "@/lib/ownerTime";
import {
  KEYS, PUSH_KIND, PUSH_TITLE, normalizeOwnerBot, dueAt, meetingMsg, clientMsg, taskMsg, planMsg, nextMsg, newLeadMsg, postponeMsg,
  parseCallback, nextWorkdayStart, tomorrowSameTime, clientLang, leadUrl, icsText, type OwnerBotSettings, type Meeting, type TaskRow, type Msg,
} from "@/lib/ownerBot";
import { changeStage, completeTask, createTask, logNote, moveTask, noAnswer, onStageChange, setMeeting } from "@/lib/leadOpsServer";

// ── transport (swapped by tests: no real Telegram) ──
export type TgCall = (method: string, payload: Record<string, unknown>) => Promise<{ ok: boolean; result?: unknown }>;
const realTg: TgCall = async (method, payload) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false };
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(8000) });
    return (await r.json().catch(() => ({ ok: r.ok }))) as { ok: boolean; result?: unknown };
  } catch { return { ok: false }; }
};
let tg: TgCall = realTg;
export function setTelegramTransport(fn: TgCall | null) { tg = fn ?? realTg; }

export function appUrl(): string {
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return (process.env.APP_URL || (prod ? `https://${prod}` : process.env.NEXTAUTH_URL) || "").replace(/\/+$/, "");
}

async function send(s: OwnerBotSettings, m: Msg): Promise<boolean> {
  const r = await tg("sendMessage", {
    chat_id: s.chatId, text: m.text, parse_mode: "HTML", disable_web_page_preview: true,
    ...(m.buttons.some((r) => r.length) ? { reply_markup: { inline_keyboard: m.buttons.filter((r) => r.length) } } : {}),
  });
  return !!r.ok;
}

// ── tables & settings ──
let ready: Promise<unknown> | null = null;
export function ensureBotTables() {
  ready ??= (async () => {
    await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "BotSent" ("key" TEXT PRIMARY KEY, "sentAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "BotTaskMute" ("taskId" TEXT PRIMARY KEY, "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "BotQueueSkip" ("leadId" TEXT PRIMARY KEY, "until" TIMESTAMPTZ(3) NOT NULL)`);
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

export async function getOwnerBot(): Promise<OwnerBotSettings> {
  const rows = await db.setting.findMany({ where: { key: { in: Object.values(KEYS) } } });
  const v = (k: string) => rows.find((r) => r.key === k)?.value;
  return normalizeOwnerBot({ chat: v(KEYS.chat), tz: v(KEYS.tz), workday: v(KEYS.workday), bot: v(KEYS.bot) });
}

/** claim a key: true only for the first caller (INSERT … ON CONFLICT DO NOTHING) */
async function claim(key: string): Promise<boolean> {
  const n = await db.$executeRaw`INSERT INTO "BotSent" ("key") VALUES (${key}) ON CONFLICT ("key") DO NOTHING`;
  return n > 0;
}
async function unclaim(key: string) { await db.$executeRaw`DELETE FROM "BotSent" WHERE "key" = ${key}`; }

// ── data for the tick / plan / queue ──
const ACTIVE_LIMIT = 500;

async function salesLeads(settings: CrmSettings): Promise<QueueLead[]> {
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

async function meetingsBetween(s: OwnerBotSettings, from: Date, to: Date): Promise<Meeting[]> {
  const rows = await db.lead.findMany({ where: { kpAt: { gte: from, lte: to }, closedAt: null }, select: { id: true, number: true, name: true, phone: true, kpAt: true, customFields: true }, orderBy: { kpAt: "asc" } });
  return rows.map((r) => ({ leadId: r.id, number: r.number, name: r.name, phone: r.phone, at: r.kpAt!, lang: clientLang(r.customFields, s) }));
}

async function openTasksBetween(from: Date, to: Date): Promise<TaskRow[]> {
  await ensureBotTables();
  const rows = await db.$queryRaw<{ id: string; title: string; deadline: Date; leadId: string | null; number: number | null; name: string | null }[]>`
    SELECT t."id", t."title", t."deadline", t."leadId", l."number", l."name" FROM "Task" t LEFT JOIN "Lead" l ON l."id" = t."leadId"
    WHERE t."status" <> 'DONE' AND t."deadline" >= ${from} AND t."deadline" <= ${to}
      AND NOT EXISTS (SELECT 1 FROM "BotTaskMute" m WHERE m."taskId" = t."id") ORDER BY t."deadline"`;
  return rows.map((r) => ({ id: r.id, title: r.title, deadline: r.deadline, leadId: r.leadId, leadNumber: r.number, leadName: r.name }));
}

function dayBounds(now: Date, s: OwnerBotSettings) {
  const day = zoned(now, s.tz).day;
  return { day, from: zonedToUtc(day, "00:00", s.tz), to: new Date(zonedToUtc(day, "23:59", s.tz).getTime() + 59_999) };
}

async function skipped(now: Date): Promise<Set<string>> {
  await ensureBotTables();
  const r = await db.$queryRaw<{ leadId: string }[]>`SELECT "leadId" FROM "BotQueueSkip" WHERE "until" > ${now}`;
  return new Set(r.map((x) => x.leadId));
}

export async function buildPlan(now: Date, s: OwnerBotSettings) {
  const settings = await getCrmSettings();
  const { day, from, to } = dayBounds(now, s);
  const leads = await salesLeads(settings);
  return { day, meetings: await meetingsBetween(s, from, to), tasks: await openTasksBetween(from, to), queue: callQueue(leads, now, s.tz), prepay: stalePrepayments(leads, now, s.prepaymentDays) };
}

export async function queueNow(now: Date, s: OwnerBotSettings) {
  const settings = await getCrmSettings();
  return callQueue(await salesLeads(settings), now, s.tz, await skipped(now));
}

// ── the tick ──
export function icsUrl(leadId: string, at: Date): string {
  const base = appUrl();
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET || process.env.CRON_SECRET;
  if (!base || !secret) return "";
  return `${base}/api/bot/ics?lead=${leadId}&t=${at.getTime()}&sig=${icsSig(leadId, at.getTime())}`;
}
export function icsSig(leadId: string, t: number) {
  return createHmac("sha256", process.env.TELEGRAM_WEBHOOK_SECRET || process.env.CRON_SECRET || "-").update(`ics:${leadId}:${t}`).digest("hex").slice(0, 32);
}
export function icsOk(leadId: string, t: number, sig: string) {
  const a = Buffer.from(icsSig(leadId, t)), b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}
export async function icsFor(leadId: string, t: number): Promise<string | null> {
  const l = await db.lead.findUnique({ where: { id: leadId }, select: { number: true, name: true, kpAt: true } });
  if (!l?.kpAt || l.kpAt.getTime() !== t) return null;
  return icsText(`crm-meeting-${leadId}-${t}@crm`, `Зустріч #${l.number}${l.name ? ` · ${l.name}` : ""}`, l.kpAt, 60, appUrl() ? leadUrl(appUrl(), l.number) : "");
}

export type TickResult = { off?: true; sent: string[]; skipped: string[] };
export async function runTick(now = new Date()): Promise<TickResult> {
  const s = await getOwnerBot();
  if (!s.enabled) return { off: true, sent: [], skipped: [] };
  await ensureBotTables();
  const base = appUrl();
  const meetings = await meetingsBetween(s, new Date(now.getTime() - 20 * 60_000), new Date(now.getTime() + 3.2 * 3600_000));
  const { from, to } = dayBounds(now, s);
  const tasks = await openTasksBetween(from, new Date(Math.max(to.getTime(), now.getTime() + 3600_000)));
  const due = dueAt(now, s, meetings, tasks);
  const sent: string[] = [], skippedKeys: string[] = [];
  for (const d of due) {
    if (!(await claim(d.key))) { skippedKeys.push(d.key); continue; }
    const msg = d.kind === "meeting" ? meetingMsg(base, s, d, icsUrl(d.m.leadId, d.m.at))
      : d.kind === "client" ? clientMsg(base, s, d.m)
      : d.kind === "plan" ? planMsg(base, s, d.day, await buildPlan(now, s))
      : taskMsg(base, s, d);
    if (await send(s, msg)) sent.push(d.key);
    else await unclaim(d.key); // not delivered → the next tick tries again (within the window)
  }
  return { sent, skipped: skippedKeys };
}

// ── new lead → the owner (the group chat keeps its own message) ──
export async function notifyOwnerNewLead(l: { number: number; name: string; phone: string | null; from: string }, repeatOf?: number): Promise<boolean> {
  try {
    const s = await getOwnerBot();
    if (!s.enabled) return false;
    return await send(s, newLeadMsg(appUrl(), l, repeatOf));
  } catch { return false; }
}
/** the group chat («Новий лід #N») is skipped when it IS the owner's chat and the owner bot is on — one message, not two */
export async function groupIsOwnerChat(): Promise<boolean> {
  try { const s = await getOwnerBot(); return s.enabled && String(process.env.TELEGRAM_CHAT_ID ?? "") === s.chatId; } catch { return false; }
}

// ── «Запушити» after КП / Попередньо погоджено / Інвойс / Зустріч проведена ──
export async function ensurePushTask(leadId: string, stage: string, s?: OwnerBotSettings, at?: Date, force = false): Promise<string | null> {
  const st = s ?? (await getOwnerBot());
  // on only together with the owner bot (and its own switch): the existing «Задачі» rules keep working as they are
  if (!st.enabled || !st.push.enabled || (!(stage in st.push.days) && !force)) return null;
  const open = await db.task.findFirst({ where: { leadId, autoKind: PUSH_KIND, status: { not: "DONE" } }, select: { id: true } });
  if (open) return null; // no duplicate while one is open
  const n = st.push.days[stage] ?? 2;
  const base = at ?? new Date();
  const deadline = zonedToUtc(addWorkdays(zoned(base, st.tz).day, n), st.workdayStart, st.tz);
  const r = await createTask(leadId, { title: PUSH_TITLE, deadline, autoKind: PUSH_KIND }, "owner");
  return r.ok && r.result ? r.result.id : null;
}
onStageChange(async (_settings, lead, _from, at) => { await ensurePushTask(lead.id, lead.status, undefined, at); });
/** the stage hook for the CRM's own PATCH route (same rule) */
export async function afterCrmStageChange(lead: { id: string; status: string }) {
  try { await ensurePushTask(lead.id, lead.status); } catch (e) { console.error("push task:", e instanceof Error ? e.message : e); }
}

// ── the webhook ──
export type Update = {
  update_id?: number;
  message?: { chat: { id: number | string }; text?: string };
  callback_query?: { id: string; data?: string; message?: { chat: { id: number | string }; message_id: number } };
};

export function checkWebhookSecret(header: string | null): boolean {
  const want = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!want || !header) return false;
  const a = Buffer.from(want), b = Buffer.from(header);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function handleUpdate(u: Update, now = new Date()): Promise<{ handled: string }> {
  const s = await getOwnerBot();
  const chat = String(u.message?.chat.id ?? u.callback_query?.message?.chat.id ?? "");
  if (!chat || chat !== s.chatId) return { handled: "ignored-chat" }; // only the owner
  if (!s.enabled) return { handled: "off" };
  await ensureBotTables();
  const base = appUrl();
  if (u.message) {
    const cmd = (u.message.text ?? "").trim().split(/[\s@]/)[0];
    if (cmd === "/plan" || cmd === "/today") {
      const p = await buildPlan(now, s);
      await send(s, cmd === "/plan" ? planMsg(base, s, p.day, p) : planMsg(base, s, p.day, { ...p, queue: [], prepay: [] }));
      return { handled: cmd };
    }
    if (cmd === "/next" || cmd === "/start") {
      const q = await queueNow(now, s);
      await send(s, cmd === "/start" ? { text: "Привіт! Команди: /plan — план дня, /today — зустрічі й задачі, /next — дзвінки по одному.", buttons: [] } : nextMsg(base, s, q[0], q.length));
      return { handled: cmd };
    }
    return { handled: "unknown-command" };
  }
  const cq = u.callback_query!;
  const cb = parseCallback(cq.data);
  await tg("answerCallbackQuery", { callback_query_id: cq.id });
  if (!cb) return { handled: "bad-callback" };
  const lead = (id: string) => db.lead.findUnique({ where: { id }, select: { id: true, number: true, name: true, kpAt: true } });
  const done = async (text: string) => { await send(s, { text, buttons: [] }); };
  switch (cb.op) {
    case "mr": { const l = await lead(cb.id); if (!l) break; await logNote(l.id, "Бот: власник памʼятає про зустріч"); await recordAction(l.id, "comment", "owner"); await done(`👍 Записав: памʼятаєш про зустріч #${l.number}`); break; }
    case "mi": { const l = await lead(cb.id); if (!l) break; await logNote(l.id, "Бот: власник на зустрічі"); await recordAction(l.id, "comment", "owner"); await done(`Удачі на зустрічі #${l.number}!`); break; }
    case "md": {
      const l = await lead(cb.id); if (!l) break;
      const r = await changeStage(l.id, "MEETING_DONE", "owner", { at: now });
      await logNote(l.id, "Бот: зустріч проведена (власник у Telegram)");
      await send(s, { text: r.ok ? `✅ #${l.number}: «Зустріч проведена»` : `Не вдалося змінити стадію: ${r.error}`, buttons: base ? [[{ text: "Картка", url: leadUrl(base, l.number) }]] : [] });
      break;
    }
    case "mp": { const l = await lead(cb.id); if (!l?.kpAt) break; await send(s, postponeMsg(base, s, { leadId: l.id, number: l.number, at: l.kpAt })); break; }
    case "m1": case "mt": {
      const l = await lead(cb.id); if (!l?.kpAt) break;
      const to = cb.op === "m1" ? new Date(l.kpAt.getTime() + 3600_000) : tomorrowSameTime(l.kpAt, s);
      await setMeeting(l.id, to, "owner");
      await done(`📅 Зустріч #${l.number} перенесено на ${zoned(to, s.tz).day.slice(8, 10)}.${zoned(to, s.tz).day.slice(5, 7)} ${zoned(to, s.tz).time}`);
      break;
    }
    case "mn": {
      const l = await lead(cb.id); if (!l) break;
      await logNote(l.id, "Бот: зустріч не відбулась");
      await createTask(l.id, { title: "Передзвонити", deadline: nextWorkdayStart(now, s) }, "owner");
      await done(`Зустріч #${l.number} не відбулась — задача «Передзвонити» на наступний робочий день`);
      break;
    }
    case "td": { const r = await completeTask(cb.id, "owner"); await done(r.ok ? "✅ Задачу виконано" : "Задачу не знайдено"); break; }
    case "tt": {
      const t = await db.task.findUnique({ where: { id: cb.id }, select: { deadline: true } });
      if (!t) { await done("Задачу не знайдено"); break; }
      await moveTask(cb.id, t.deadline ? tomorrowSameTime(t.deadline, s) : nextWorkdayStart(now, s), "owner");
      await done("➡️ Перенесено на завтра");
      break;
    }
    case "qc": case "qn": case "qs": case "ql": {
      const l = await lead(cb.id); if (!l) break;
      if (cb.op === "qc") { await db.activity.create({ data: { leadId: l.id, type: "CALL", content: "Подзвонив (власник у Telegram)" } }); await db.lead.update({ where: { id: l.id }, data: { lastContact: now } }); await recordAction(l.id, "touch", "owner"); }
      if (cb.op === "qn") await noAnswer(l.id, "owner");
      const until = cb.op === "ql" ? new Date(now.getTime() + 2 * 3600_000) : dayBounds(now, s).to; // later = 2 h; done / skip = today
      await db.$executeRaw`INSERT INTO "BotQueueSkip" ("leadId","until") VALUES (${l.id}, ${until}) ON CONFLICT ("leadId") DO UPDATE SET "until" = EXCLUDED."until"`;
      const q = await queueNow(now, s);
      await send(s, nextMsg(base, s, q[0], q.length));
      break;
    }
    case "qx": { const q = await queueNow(now, s); await send(s, nextMsg(base, s, q[0], q.length)); break; }
    default: return { handled: "unknown-callback" };
  }
  return { handled: cb.op };
}

