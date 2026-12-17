// Wall time in the owner's zone (Setting "ownerTimeZone", default Europe/Warsaw). Meetings are stored in UTC; the bot shows
// them in the owner's zone with Kyiv time next to it. Pure. Shared by the owner bot and the Bot API (identical file).
export const DEFAULT_TZ = "Europe/Warsaw";
export const KYIV = "Europe/Kyiv";

export type Zoned = { day: string; time: string; weekday: number; minutes: number }; // weekday 1 = Mon … 7 = Sun

export function zoned(at: Date, tz: string): Zoned {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" })
    .formatToParts(at).map((x) => [x.type, x.value]));
  const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1;
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, weekday: wd, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** «YYYY-MM-DD» + «HH:MM» in `tz` → the UTC instant (handles DST: two passes) */
export function zonedToUtc(day: string, time: string, tz: string): Date {
  const guess = new Date(`${day}T${time}:00Z`);
  let t = guess.getTime();
  for (let i = 0; i < 2; i++) {
    const z = zoned(new Date(t), tz);
    const shown = new Date(`${z.day}T${z.time}:00Z`).getTime();
    t += guess.getTime() - shown;
  }
  return new Date(t);
}

export const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const weekdayOf = (day: string) => { const w = new Date(`${day}T12:00:00Z`).getUTCDay(); return w === 0 ? 7 : w; };
export const isWorkday = (day: string) => weekdayOf(day) <= 5;

/** +n working days (Mon–Fri) from `day` */
export function addWorkdays(day: string, n: number): string {
  let d = day;
  let left = n;
  while (left > 0) { d = addDays(d, 1); if (isWorkday(d)) left--; }
  return d;
}

export const hm = (s: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim()); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };

/** «12:00 (Київ 13:00)»; the Kyiv part only when it differs */
export function timeBoth(at: Date, tz: string): string {
  const a = zoned(at, tz).time, k = zoned(at, KYIV).time;
  return tz === KYIV || a === k ? a : `${a} (Київ ${k})`;
}
/** «19.12 12:00 (Київ 13:00)» */
export function dateTimeBoth(at: Date, tz: string): string {
  const z = zoned(at, tz);
  return `${z.day.slice(8, 10)}.${z.day.slice(5, 7)} ${timeBoth(at, tz)}`;
}

/** quiet hours from–to (wraps midnight), in minutes of the owner's day */
export function inQuiet(at: Date, tz: string, from = "21:00", to = "09:00"): boolean {
  const m = zoned(at, tz).minutes, f = hm(from), t = hm(to);
  return f > t ? m >= f || m < t : m >= f && m < t;
}
