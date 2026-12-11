// Wall-clock time in an IANA time zone → UTC instant (no libraries). Pure, client-safe.

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    fmtCache.set(tz, f);
  }
  return f;
}

/** Offset of `tz` from UTC at instant `ms`, in minutes (Kyiv in winter → +120) */
export function tzOffsetMin(ms: number, tz: string): number {
  const p = Object.fromEntries(fmt(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000);
}

/**
 * Local wall time (y, m 1-12, d, h, mi) in `tz` → UTC Date.
 * Autumn hour that happens twice → the first (summer-time) one; spring hour that doesn't exist → shifted forward by the gap.
 */
export function zonedToUtc(y: number, m: number, d: number, h: number, mi: number, tz: string): Date {
  const wall = Date.UTC(y, m - 1, d, h, mi);
  // the two candidate offsets: the one ~a day before and ~a day after this wall time
  const o1 = tzOffsetMin(wall - 86_400_000, tz), o2 = tzOffsetMin(wall + 86_400_000, tz);
  const cands = [...new Set([o1, o2])].map((o) => wall - o * 60_000).filter((t) => wall - tzOffsetMin(t, tz) * 60_000 === t);
  if (cands.length) return new Date(Math.min(...cands));
  // in the spring gap: take the offset before the change
  return new Date(wall - o1 * 60_000);
}

/** «YYYY-MM-DD» + «HH:mm» in `tz` → Date, or null when the strings are not valid */
export function parseZoned(date: string, time: string, tz: string): Date | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  const tm = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(time.trim());
  if (!dm || !tm) return null;
  const [y, m, d, h, mi] = [+dm[1], +dm[2], +dm[3], +tm[1], +tm[2]];
  if (m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1) return null; // 31.02 etc.
  return zonedToUtc(y, m, d, h, mi, tz);
}

export const KYIV_TZ = "Europe/Kyiv";
