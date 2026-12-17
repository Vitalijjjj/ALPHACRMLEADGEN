// Events for the owner's AI bot (block 11 → outbox, 17.12). Pure: settings and WHAT is due WHEN. The CRM sends nothing to Telegram:
// due events are written to the outbox when the bot claims (every minute) and the bot delivers them (see docs/10-bot-api.md).
import { addDays, addWorkdays, hm, inQuiet, isWorkday, zoned, zonedToUtc, DEFAULT_TZ } from "@/lib/ownerTime";
import { DEFAULT_STAGE_TEMPLATES } from "@/lib/callQueue";

export const KEYS = { tz: "ownerTimeZone", workday: "workdayStart", bot: "ownerBot" } as const;
export const PUSH_STAGES = ["PROPOSAL", "PRE_AGREED", "INVOICE", "MEETING_DONE"] as const;
export const PUSH_TITLE = "Запушити";
export const PUSH_KIND = "push";

export type OwnerBotSettings = {
  enabled: boolean;              // events for the bot (reminders, plan, new leads, «Запушити»); off by default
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

export function normalizeOwnerBot(raw: { tz?: unknown; workday?: unknown; bot?: unknown }): OwnerBotSettings {
  const b = (raw.bot && typeof raw.bot === "object" ? raw.bot : {}) as Record<string, unknown>;
  const push = (b.push && typeof b.push === "object" ? b.push : {}) as Record<string, unknown>;
  const days: Record<string, number> = Object.fromEntries(PUSH_STAGES.map((s) => [s, 2]));
  for (const [k, v] of Object.entries((push.days && typeof push.days === "object" ? push.days : {}) as Record<string, unknown>)) if (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 30) days[k] = v as number;
  const tz = str(raw.tz, DEFAULT_TZ);
  const ws = str(raw.workday, "12:00");
  const asRec = (v: unknown) => Object.fromEntries(Object.entries((v && typeof v === "object" ? v : {}) as Record<string, unknown>).filter(([, x]) => typeof x === "string" && x.trim()).map(([k, x]) => [k, String(x)]));
  return {
    enabled: b.enabled === true,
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
export const WINDOW_MIN = 15; // a reminder is still created up to 15 min late (a missed claim); older ones are not
export const CLIENT_FROM = 180, CLIENT_TO = 120; // «Закинь клієнту» 3…2 h before

export type Meeting = { leadId: string; number: number; name: string; phone: string | null; at: Date; lang: string };
export type TaskRow = { id: string; title: string; deadline: Date; leadId: string | null; leadNumber: number | null; leadName: string | null; assignee: string | null };
export type Due =
  | { key: string; kind: "meeting"; offset: number; m: Meeting }
  | { key: string; kind: "client"; m: Meeting }
  | { key: string; kind: "task-am" | "task-30"; t: TaskRow }
  | { key: string; kind: "plan"; day: string }
  | { key: string; kind: "calls"; day: string };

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
    if (isWorkday(z.day) && z.minutes >= start && z.minutes < start + 60) out.push({ key: `calls:${z.day}`, kind: "calls", day: z.day });
  }
  return out;
}

/** an immediate event (new lead, «Запушити») created in the quiet hours waits for their end */
export function deliverAt(now: Date, s: OwnerBotSettings): Date {
  if (!inQuiet(now, s.tz, s.quietFrom, s.quietTo)) return now;
  const z = zoned(now, s.tz);
  const end = zonedToUtc(z.day, s.quietTo, s.tz);
  return end.getTime() > now.getTime() ? end : zonedToUtc(addDays(z.day, 1), s.quietTo, s.tz);
}

/** the moment an event «belongs to» (its dueAt in the outbox; staleness counts from it) */
export function dueInstant(d: Due, s: OwnerBotSettings, now: Date): Date {
  if (d.kind === "meeting") return new Date(d.m.at.getTime() - d.offset * 60_000);
  if (d.kind === "client") return new Date(d.m.at.getTime() - CLIENT_FROM * 60_000);
  if (d.kind === "task-30") return new Date(d.t.deadline.getTime() - 30 * 60_000);
  if (d.kind === "task-am") return zonedToUtc(zoned(d.t.deadline, s.tz).day, s.workdayStart, s.tz);
  if (d.kind === "plan") return new Date(zonedToUtc(d.day, s.workdayStart, s.tz).getTime() - 30 * 60_000);
  if (d.kind === "calls") return zonedToUtc(d.day, s.workdayStart, s.tz);
  return now;
}

// ── links ──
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

export function clientText(s: OwnerBotSettings, m: Meeting) {
  const tpl = s.clientText[m.lang] ?? s.clientText.uk;
  return tpl.replace(/\{time\}/g, zoned(m.at, "Europe/Kyiv").time); // the client hears Kyiv time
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

/** the client's language for «Закинь клієнту»: a lead field if any (customFields lang / language / мова), else Ukrainian */
export function clientLang(cf: unknown, s: OwnerBotSettings): string {
  const c = (cf && typeof cf === "object" ? cf : {}) as Record<string, unknown>;
  const v = String(c.lang ?? c.language ?? c["мова"] ?? "").toLowerCase().slice(0, 2);
  const map: Record<string, string> = { ua: "uk", uk: "uk", ru: "ru", en: "en", pl: "pl" };
  return map[v] && s.clientText[map[v]] ? map[v] : "uk";
}
