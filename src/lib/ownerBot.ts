// The owner's Telegram bot (night 17.12, block 11). Pure: settings, what is due at a tick, message texts and buttons.
// Writes only to the owner's chat (Setting "ownerTelegramChatId", default 717526393); the group chat keeps its «Новий лід #N».
import { addDays, addWorkdays, dateTimeBoth, hm, inQuiet, isWorkday, timeBoth, zoned, zonedToUtc, DEFAULT_TZ } from "@/lib/ownerTime";
import { DEFAULT_STAGE_TEMPLATES, type QueueEntry } from "@/lib/callQueue";

export const DEFAULT_OWNER_CHAT = "717526393";
export const KEYS = { chat: "ownerTelegramChatId", tz: "ownerTimeZone", workday: "workdayStart", bot: "ownerBot" } as const;
export const PUSH_STAGES = ["PROPOSAL", "PRE_AGREED", "INVOICE", "MEETING_DONE"] as const;
export const PUSH_TITLE = "Запушити";
export const PUSH_KIND = "push";

export type OwnerBotSettings = {
  enabled: boolean;              // the whole bot (messages to the owner, reminders, plan); off by default
  chatId: string;
  tz: string;
  workdayStart: string;          // «12:00», Mon–Fri; the plan comes 30 min before
  quietFrom: string; quietTo: string;
  prepaymentDays: number;        // «Передоплата отримана» longer than N days → a line in the plan
  push: { enabled: boolean; days: Record<string, number> }; // auto task «Запушити» after these stages, in N working days
  clientText: Record<string, string>; // «Закинь клієнту» by language; {time} = meeting time
  stageTemplates: Record<string, string>;
};

export const DEFAULT_CLIENT_TEXT: Record<string, string> = {
  uk: "Добрий день! Нагадуємо про нашу зустріч сьогодні о {time}. Підкажіть, будь ласка, чи все в силі?",
  ru: "Добрый день! Напоминаем о нашей встрече сегодня в {time}. Подскажите, пожалуйста, всё в силе?",
  en: "Hello! A reminder about our meeting today at {time}. Is everything still on?",
  pl: "Dzień dobry! Przypominamy o naszym spotkaniu dziś o {time}. Czy wszystko aktualne?",
};

const str = (v: unknown, d: string) => (typeof v === "string" && v.trim() ? v.trim() : d);
const validTz = (tz: string) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } };

export function normalizeOwnerBot(raw: { chat?: unknown; tz?: unknown; workday?: unknown; bot?: unknown }): OwnerBotSettings {
  const b = (raw.bot && typeof raw.bot === "object" ? raw.bot : {}) as Record<string, unknown>;
  const push = (b.push && typeof b.push === "object" ? b.push : {}) as Record<string, unknown>;
  const days: Record<string, number> = Object.fromEntries(PUSH_STAGES.map((s) => [s, 2]));
  for (const [k, v] of Object.entries((push.days && typeof push.days === "object" ? push.days : {}) as Record<string, unknown>)) if (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 30) days[k] = v as number;
  const tz = str(raw.tz, DEFAULT_TZ);
  const ws = str(raw.workday, "12:00");
  const asRec = (v: unknown) => Object.fromEntries(Object.entries((v && typeof v === "object" ? v : {}) as Record<string, unknown>).filter(([, x]) => typeof x === "string" && x.trim()).map(([k, x]) => [k, String(x)]));
  return {
    enabled: b.enabled === true,
    chatId: str(typeof raw.chat === "number" ? String(raw.chat) : raw.chat, DEFAULT_OWNER_CHAT),
    tz: validTz(tz) ? tz : DEFAULT_TZ,
    workdayStart: Number.isFinite(hm(ws)) ? ws : "12:00",
    quietFrom: Number.isFinite(hm(str(b.quietFrom, ""))) ? str(b.quietFrom, "") : "21:00",
    quietTo: Number.isFinite(hm(str(b.quietTo, ""))) ? str(b.quietTo, "") : "09:00",
    prepaymentDays: Number.isInteger(b.prepaymentDays) && (b.prepaymentDays as number) >= 0 ? (b.prepaymentDays as number) : 3,
    push: { enabled: push.enabled !== false, days },
    clientText: { ...DEFAULT_CLIENT_TEXT, ...asRec(b.clientText) },
    stageTemplates: { ...DEFAULT_STAGE_TEMPLATES, ...asRec(b.stageTemplates) },
  };
}

// ── what is due at a tick ──

export const MEETING_OFFSETS = [120, 60, 30, 10, 0] as const; // minutes before the start
export const WINDOW_MIN = 15; // a reminder still goes out up to 15 min late (a missed tick); older ones are dropped
export const CLIENT_FROM = 180, CLIENT_TO = 120; // «Закинь клієнту» 3…2 h before

export type Meeting = { leadId: string; number: number; name: string; phone: string | null; at: Date; lang: string };
export type TaskRow = { id: string; title: string; deadline: Date; leadId: string | null; leadNumber: number | null; leadName: string | null };
export type Due =
  | { key: string; kind: "meeting"; offset: number; m: Meeting }
  | { key: string; kind: "client"; m: Meeting }
  | { key: string; kind: "task-am" | "task-30"; t: TaskRow }
  | { key: string; kind: "plan"; day: string };

const minsLeft = (at: Date, now: Date) => (at.getTime() - now.getTime()) / 60_000;

/** everything due now (not yet filtered by «already sent») */
export function dueAt(now: Date, s: OwnerBotSettings, meetings: Meeting[], tasks: TaskRow[]): Due[] {
  const out: Due[] = [];
  const quietNow = inQuiet(now, s.tz, s.quietFrom, s.quietTo);
  for (const m of meetings) {
    const left = minsLeft(m.at, now);
    // quiet hours: only reminders of meetings that themselves start in the quiet hours
    if (quietNow && !inQuiet(m.at, s.tz, s.quietFrom, s.quietTo)) continue;
    const offset = MEETING_OFFSETS.find((o) => left <= o && left > o - WINDOW_MIN && (o === 0 || left > 0));
    if (offset !== undefined) out.push({ key: `meet:${m.leadId}:${m.at.getTime()}:${offset}`, kind: "meeting", offset, m });
    if (left <= CLIENT_FROM && left > CLIENT_TO && m.phone) out.push({ key: `client:${m.leadId}:${m.at.getTime()}`, kind: "client", m });
  }
  if (!quietNow) {
    const z = zoned(now, s.tz);
    const start = hm(s.workdayStart);
    for (const t of tasks) {
      const tz = zoned(t.deadline, s.tz);
      const timed = tz.minutes !== 0 && tz.minutes !== 23 * 60 + 59; // a date-only task has 00:00 / 23:59
      if (tz.day === z.day && z.minutes >= start && z.minutes < start + 180) out.push({ key: `task-am:${t.id}:${tz.day}`, kind: "task-am", t });
      const left = minsLeft(t.deadline, now);
      if (timed && left <= 30 && left > 30 - WINDOW_MIN) out.push({ key: `task-30:${t.id}:${t.deadline.getTime()}`, kind: "task-30", t });
    }
    if (isWorkday(z.day) && z.minutes >= start - 30 && z.minutes < start + 60) out.push({ key: `plan:${z.day}`, kind: "plan", day: z.day });
  }
  return out;
}

// ── texts ──

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const who = (n: number, name: string) => `#${n}${name.trim() ? ` · ${esc(name.trim())}` : ""}`;
export type Button = { text: string; url?: string; callback_data?: string };
export type Msg = { text: string; buttons: Button[][] };

export function leadUrl(base: string, n: number) { return `${base.replace(/\/$/, "")}/leads/${n}`; }

/** Google Calendar «render» link (no account data; title and time only) */
export function gcalLink(title: string, at: Date, minutes = 60, details = "") {
  const f = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const end = new Date(at.getTime() + minutes * 60_000);
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${f(at)}/${f(end)}${details ? `&details=${encodeURIComponent(details)}` : ""}`;
}

export function icsText(uid: string, title: string, at: Date, minutes = 60, url = ""): string {
  const f = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const clean = (s: string) => s.replace(/[\\,;]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//CRM//owner-bot//UK", "BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${f(new Date())}`, `DTSTART:${f(at)}`,
    `DTEND:${f(new Date(at.getTime() + minutes * 60_000))}`, `SUMMARY:${clean(title)}`, ...(url ? [`URL:${url}`] : []),
    "BEGIN:VALARM", "TRIGGER:-PT30M", "ACTION:DISPLAY", `DESCRIPTION:${clean(title)}`, "END:VALARM", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
}

export function newLeadMsg(base: string, l: { number: number; name: string; phone: string | null; from: string }, repeatOf?: number): Msg {
  const head = repeatOf ? `🔁 Повторна заявка до ліда #${repeatOf}` : `🆕 Новий лід #${l.number}`;
  return {
    text: [head, `Звідки: ${esc(l.from || "—")}`, l.name.trim() ? `Імʼя: ${esc(l.name.trim())}` : "", l.phone ? `Телефон: <code>${esc(l.phone)}</code>` : ""].filter(Boolean).join("\n"),
    buttons: base ? [[{ text: "Відкрити в CRM", url: leadUrl(base, repeatOf ?? l.number) }]] : [],
  };
}

const IN = (o: number) => (o === 120 ? "через 2 год" : o === 60 ? "через 1 год" : `через ${o} хв`);
export function meetingMsg(base: string, s: OwnerBotSettings, d: Extract<Due, { kind: "meeting" }>, icsUrl: string): Msg {
  const { m, offset } = d;
  const when = timeBoth(m.at, s.tz);
  const link: Button[] = base ? [{ text: "Картка", url: leadUrl(base, m.number) }] : [];
  if (offset === 0) return {
    text: `🟢 Зустріч починається · ${when}\n${who(m.number, m.name)}`,
    buttons: [[{ text: "Я на зустрічі", callback_data: `mi:${m.leadId}` }, { text: "Провів", callback_data: `md:${m.leadId}` }],
      [{ text: "Перенести", callback_data: `mp:${m.leadId}` }, { text: "Не відбулась", callback_data: `mn:${m.leadId}` }], link],
  };
  if (offset === 120) return {
    text: `📅 Зустріч ${IN(offset)} · ${when}\n${who(m.number, m.name)}`,
    buttons: [[{ text: "Памʼятаю", callback_data: `mr:${m.leadId}` }],
      [{ text: "Додати в календар", url: gcalLink(`Зустріч #${m.number}${m.name ? ` · ${m.name}` : ""}`, m.at, 60, base ? leadUrl(base, m.number) : "") }, ...(icsUrl ? [{ text: ".ics", url: icsUrl }] : [])], link],
  };
  return { text: `⏰ Зустріч ${IN(offset)} · ${when}\n${who(m.number, m.name)}`, buttons: [link] };
}

export function clientText(s: OwnerBotSettings, m: Meeting) {
  const tpl = s.clientText[m.lang] ?? s.clientText.uk;
  return tpl.replace(/\{time\}/g, zoned(m.at, "Europe/Kyiv").time); // the client hears Kyiv time
}
export function clientMsg(base: string, s: OwnerBotSettings, m: Meeting): Msg {
  return {
    text: `✉️ Закинь клієнту: ${who(m.number, m.name)} (зустріч о ${timeBoth(m.at, s.tz)})\nТелефон: <code>${esc(m.phone ?? "")}</code>\n<code>${esc(clientText(s, m))}</code>`,
    buttons: base ? [[{ text: "Картка", url: leadUrl(base, m.number) }]] : [],
  };
}

export function taskMsg(base: string, s: OwnerBotSettings, d: Extract<Due, { kind: "task-am" | "task-30" }>): Msg {
  const t = d.t;
  const when = d.kind === "task-30" ? `через 30 хв · ${timeBoth(t.deadline, s.tz)}` : `сьогодні${zoned(t.deadline, s.tz).minutes ? ` о ${timeBoth(t.deadline, s.tz)}` : ""}`;
  return {
    text: `✅ Задача ${when}\n${esc(t.title)}${t.leadNumber ? `\n${who(t.leadNumber, t.leadName ?? "")}` : ""}`,
    buttons: [[{ text: "Зроблено", callback_data: `td:${t.id}` }, { text: "Перенести на завтра", callback_data: `tt:${t.id}` }],
      ...(base && t.leadNumber ? [[{ text: "Картка", url: leadUrl(base, t.leadNumber) }]] : [])],
  };
}

const days = (n: number) => (n === 0 ? "сьогодні" : `${n} дн без дії`);
export function queueLine(base: string, s: OwnerBotSettings, e: QueueEntry, i: number) {
  const tpl = s.stageTemplates[e.status];
  return `${i + 1}. ${base ? `<a href="${leadUrl(base, e.number)}">#${e.number}</a>` : `#${e.number}`} ${esc(e.name || "—")} · ${esc(e.stageLabel)} · ${e.agreedAt ? `домовились о ${timeBoth(e.agreedAt, s.tz)}` : days(e.idleDays)}`
    + `${e.phone ? ` · <code>${esc(e.phone)}</code>` : ""}${tpl ? `\n   ↳ ${esc(tpl)}` : ""}`;
}

export const PLAN_MAX = 15;
export function planMsg(base: string, s: OwnerBotSettings, day: string, p: { meetings: Meeting[]; tasks: TaskRow[]; queue: QueueEntry[]; prepay: { number: number; name: string; idleDays: number }[] }): Msg {
  const d = `${day.slice(8, 10)}.${day.slice(5, 7)}`;
  const parts = [`☀️ План на ${d}`];
  parts.push(`\n<b>Зустрічі</b>${p.meetings.length ? "" : ": немає"}`);
  for (const m of p.meetings) parts.push(`• ${timeBoth(m.at, s.tz)} — ${who(m.number, m.name)}`);
  parts.push(`\n<b>Задачі</b>${p.tasks.length ? "" : ": немає"}`);
  for (const t of p.tasks) parts.push(`• ${zoned(t.deadline, s.tz).minutes ? `${timeBoth(t.deadline, s.tz)} ` : ""}${esc(t.title)}${t.leadNumber ? ` (#${t.leadNumber})` : ""}`);
  parts.push(`\n<b>Кому дзвонити</b>${p.queue.length ? ` (${p.queue.length})` : ": нікому"}`);
  p.queue.slice(0, PLAN_MAX).forEach((e, i) => parts.push(queueLine(base, s, e, i)));
  if (p.queue.length > PLAN_MAX) parts.push(`… ще ${p.queue.length - PLAN_MAX} — /next`);
  if (p.prepay.length) parts.push(`\n⚠️ «Передоплата отримана» понад ${s.prepaymentDays} дн: ${p.prepay.map((x) => `#${x.number} (${x.idleDays} дн)`).join(", ")}`);
  return { text: parts.join("\n"), buttons: [[{ text: "По одному → /next", callback_data: "qx:start" }]] };
}

export function nextMsg(base: string, s: OwnerBotSettings, e: QueueEntry | undefined, left: number): Msg {
  if (!e) return { text: "Черга на сьогодні порожня 🎉", buttons: [] };
  return {
    text: `📞 ${queueLine(base, s, e, 0).replace(/^1\. /, "")}\n(у черзі ще ${left - 1})`,
    buttons: [[{ text: "Подзвонив", callback_data: `qc:${e.id}` }, { text: "Не відповів", callback_data: `qn:${e.id}` }],
      [{ text: "Пропустити", callback_data: `qs:${e.id}` }, { text: "Пізніше", callback_data: `ql:${e.id}` }]],
  };
}

export function postponeMsg(base: string, s: OwnerBotSettings, m: { leadId: string; number: number; at: Date }): Msg {
  const z = zoned(m.at, s.tz);
  const tomorrow = zonedToUtc(addDays(z.day, 1), z.time, s.tz);
  return {
    text: `Перенести зустріч #${m.number} (${dateTimeBoth(m.at, s.tz)})?`,
    buttons: [[{ text: "+1 година", callback_data: `m1:${m.leadId}` }, { text: `Завтра о ${zoned(tomorrow, s.tz).time}`, callback_data: `mt:${m.leadId}` }],
      ...(base ? [[{ text: "Вибрати в CRM", url: leadUrl(base, m.number) }]] : [])],
  };
}

/** next working day at the start of the workday (a «Передзвонити» task, a moved task) */
export function nextWorkdayStart(now: Date, s: OwnerBotSettings, n = 1): Date {
  return zonedToUtc(addWorkdays(zoned(now, s.tz).day, n), s.workdayStart, s.tz);
}

/** «Перенести на завтра»: the same wall time tomorrow (a date-only task stays date-only) */
export function tomorrowSameTime(at: Date, s: OwnerBotSettings): Date {
  const z = zoned(at, s.tz);
  return zonedToUtc(addDays(z.day, 1), z.time, s.tz);
}

export type Callback = { op: string; id: string };
export function parseCallback(data: string | undefined): Callback | null {
  const m = /^([a-z][a-z0-9]):([\w-]{1,40})$/.exec(data ?? "");
  return m ? { op: m[1], id: m[2] } : null;
}

/** the client's language for «Закинь клієнту»: a lead field if any (customFields lang / language / мова), else Ukrainian */
export function clientLang(cf: unknown, s: OwnerBotSettings): string {
  const c = (cf && typeof cf === "object" ? cf : {}) as Record<string, unknown>;
  const v = String(c.lang ?? c.language ?? c["мова"] ?? "").toLowerCase().slice(0, 2);
  const map: Record<string, string> = { ua: "uk", uk: "uk", ru: "ru", en: "en", pl: "pl" };
  return map[v] && s.clientText[map[v]] ? map[v] : "uk";
}
