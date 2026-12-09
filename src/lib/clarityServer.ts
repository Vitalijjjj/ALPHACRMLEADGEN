// «Дашборд → Сайт → Поведінка (Clarity)» on the server: the once-a-day Clarity request, storing by day, the report.
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { ensureSiteSchema } from "@/lib/siteSchema";
import { dayKey, type DayRange } from "@/lib/seo";
import {
  CLARITY_API, CLARITY_QUERY, clarityDataDay, clarityRequestDay, flagProblems, parseClarity,
  type ClarityReport, type ClarityRow, type ClarityStatus,
} from "@/lib/clarity";

const toDay = (k: string) => new Date(`${k}T00:00:00Z`);
const num = (v: unknown) => (v == null ? 0 : Number(v));

export const clarityToken = () => process.env.CLARITY_TOKEN?.trim() || null;
export const clarityProjectId = () => process.env.CLARITY_PROJECT_ID?.trim() || null;

/** Writes one day: deletes the day, then inserts — a repeated run for the same day overwrites, never duplicates */
export async function writeClarityDay(day: string, rows: ClarityRow[]) {
  await ensureSiteSchema();
  const date = toDay(day);
  await db.$transaction(async (tx) => {
    await tx.clarityDay.deleteMany({ where: { date } });
    if (rows.length) await tx.clarityDay.createMany({
      data: rows.map((r) => ({ date, ...r, extra: Object.keys(r.extra).length ? (r.extra as Prisma.InputJsonValue) : Prisma.JsonNull })),
      skipDuplicates: true,
    });
  });
}

export type ClaritySyncResult = {
  ok: boolean; skipped?: boolean; error?: string; httpStatus?: number;
  requestDay: string; dataDay?: string; rows?: number; at?: string;
};
type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/**
 * One request a day at most (Clarity allows 10 per project per day, data only for the last 1–3 days).
 * The day is claimed FIRST by inserting the counter row (primary key = Kyiv day): a second press / a parallel cron
 * finds the row and does not call Clarity. A failed request still uses the day (Clarity may have counted it).
 * `now` / `fetcher` — for the fixture check only.
 */
export async function runClaritySync(opts: { now?: Date; fetcher?: Fetcher } = {}): Promise<ClaritySyncResult> {
  await ensureSiteSchema();
  const now = opts.now ?? new Date();
  const requestDay = clarityRequestDay(now);
  const token = clarityToken();
  if (!token) return { ok: false, requestDay, error: "CLARITY_TOKEN не підключено" };

  const claimed = await db.$queryRaw<{ day: Date }[]>`
    INSERT INTO "ClarityFetch" ("day", "at") VALUES (${toDay(requestDay)}, ${now}) ON CONFLICT ("day") DO NOTHING RETURNING "day"`;
  if (!claimed.length) {
    const f = await db.clarityFetch.findUnique({ where: { day: toDay(requestDay) } });
    return { ok: true, skipped: true, requestDay, at: f?.at.toISOString(), dataDay: f?.dataDay ? dayKey(f.dataDay) : undefined, rows: f?.rows };
  }

  const dataDay = clarityDataDay(now);
  let status: number | undefined;
  try {
    const res = await (opts.fetcher ?? fetch)(`${CLARITY_API}?${CLARITY_QUERY}`, {
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(30_000), cache: "no-store",
    });
    status = res.status;
    const text = await res.text();
    if (!res.ok) {
      const why = res.status === 401 || res.status === 403 ? "токен Clarity недійсний або без доступу"
        : res.status === 429 ? "перевищено ліміт Clarity (10 запитів на добу на проєкт)" : `HTTP ${res.status}`;
      throw new Error(`Clarity: ${why}${text ? ` — ${text.slice(0, 200)}` : ""}`);
    }
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { throw new Error("Clarity: відповідь не JSON"); }
    const rows = parseClarity(raw);
    await writeClarityDay(dataDay, rows);
    await db.clarityFetch.update({
      where: { day: toDay(requestDay) },
      data: { ok: true, status, error: null, rows: rows.length, dataDay: toDay(dataDay), raw: raw as Prisma.InputJsonValue },
    });
    return { ok: true, requestDay, dataDay, rows: rows.length, httpStatus: status, at: now.toISOString() };
  } catch (e) {
    const error = e instanceof Error ? (e.name === "TimeoutError" ? "Clarity не відповів за 30 с" : e.message) : String(e);
    await db.clarityFetch.update({ where: { day: toDay(requestDay) }, data: { ok: false, status: status ?? null, error: error.slice(0, 500) } });
    return { ok: false, requestDay, error, httpStatus: status };
  }
}

/** Re-parses a stored response (no new request) — after a parser fix */
export async function reparseClarityFetch(requestDay: string): Promise<number> {
  const f = await db.clarityFetch.findUnique({ where: { day: toDay(requestDay) } });
  if (!f?.raw || !f.dataDay) return 0;
  const rows = parseClarity(f.raw);
  await writeClarityDay(dayKey(f.dataDay), rows);
  await db.clarityFetch.update({ where: { day: f.day }, data: { rows: rows.length } });
  return rows.length;
}

export async function clarityStatus(now = new Date()): Promise<ClarityStatus> {
  await ensureSiteSchema();
  const [last, bounds, today] = await Promise.all([
    db.clarityFetch.findFirst({ orderBy: { day: "desc" }, select: { day: true, at: true, ok: true, error: true, rows: true, dataDay: true } }),
    db.clarityDay.aggregate({ _min: { date: true }, _max: { date: true } }),
    db.clarityFetch.findUnique({ where: { day: toDay(clarityRequestDay(now)) }, select: { day: true } }),
  ]);
  return {
    token: !!clarityToken(), projectId: clarityProjectId(),
    since: bounds._min.date ? dayKey(bounds._min.date) : null,
    lastDay: bounds._max.date ? dayKey(bounds._max.date) : null,
    last: last ? { day: dayKey(last.day), at: last.at.toISOString(), ok: last.ok, error: last.error, rows: last.rows, dataDay: last.dataDay ? dayKey(last.dataDay) : null } : null,
    usedToday: !!today,
  };
}

type RawPage = {
  url: string; sessions: unknown; scrollW: unknown; scrollN: unknown; activeW: unknown; activeN: unknown; totalW: unknown; totalN: unknown;
  dead: unknown; rage: unknown; quick: unknown; excess: unknown; script: unknown;
};
/** Time / scroll are averages per session → weighted by sessions when summing days / devices */
const AGG = Prisma.sql`COALESCE(SUM(sessions),0) AS sessions,
  SUM("scrollDepth" * GREATEST(sessions,1)) AS "scrollW", SUM(CASE WHEN "scrollDepth" IS NULL THEN 0 ELSE GREATEST(sessions,1) END) AS "scrollN",
  SUM("activeTimeSec" * GREATEST(sessions,1)) AS "activeW", SUM(CASE WHEN "activeTimeSec" IS NULL THEN 0 ELSE GREATEST(sessions,1) END) AS "activeN",
  SUM("totalTimeSec" * GREATEST(sessions,1)) AS "totalW", SUM(CASE WHEN "totalTimeSec" IS NULL THEN 0 ELSE GREATEST(sessions,1) END) AS "totalN",
  COALESCE(SUM("deadClicks"),0) AS dead, COALESCE(SUM("rageClicks"),0) AS rage, COALESCE(SUM(quickbacks),0) AS quick,
  COALESCE(SUM("excessiveScrolls"),0) AS excess, COALESCE(SUM("scriptErrors"),0) AS script`;
const avg = (w: unknown, k: unknown) => (num(k) ? Math.round((num(w) / num(k)) * 100) / 100 : null);
const pageOf = (r: RawPage) => ({
  url: r.url, sessions: num(r.sessions),
  scrollDepth: avg(r.scrollW, r.scrollN), activeTimeSec: avg(r.activeW, r.activeN), totalTimeSec: avg(r.totalW, r.totalN),
  deadClicks: num(r.dead), rageClicks: num(r.rage), quickbacks: num(r.quick), excessiveScrolls: num(r.excess), scriptErrors: num(r.script),
});

export async function clarityReport(range: DayRange, device: string | null): Promise<ClarityReport> {
  const status = await clarityStatus();
  const where = Prisma.sql`date BETWEEN ${toDay(range.from)} AND ${toDay(range.to)}${device ? Prisma.sql` AND device = ${device}` : Prisma.empty}`;
  const [pages, tot, devices] = await Promise.all([
    db.$queryRaw<RawPage[]>`SELECT url, ${AGG} FROM "ClarityDay" WHERE ${where} GROUP BY url
      HAVING SUM(sessions) > 0 ORDER BY SUM(sessions) DESC, url LIMIT 300`,
    db.$queryRaw<RawPage[]>`SELECT '' AS url, ${AGG} FROM "ClarityDay" WHERE ${where}`,
    db.$queryRaw<{ device: string; sessions: unknown }[]>`SELECT device, SUM(sessions) AS sessions FROM "ClarityDay"
      WHERE date BETWEEN ${toDay(range.from)} AND ${toDay(range.to)} GROUP BY device HAVING SUM(sessions) > 0 ORDER BY SUM(sessions) DESC`,
  ]);
  const flagged = flagProblems(pages.map(pageOf));
  const t = pageOf(tot[0] ?? ({ url: "" } as RawPage));
  const total = { sessions: t.sessions, scrollDepth: t.scrollDepth, activeTimeSec: t.activeTimeSec, totalTimeSec: t.totalTimeSec,
    deadClicks: t.deadClicks, rageClicks: t.rageClicks, quickbacks: t.quickbacks, excessiveScrolls: t.excessiveScrolls, scriptErrors: t.scriptErrors };
  return {
    status, device,
    devices: devices.map((d) => ({ key: d.device, sessions: num(d.sessions) })),
    total, medians: flagged.medians, pages: flagged.pages,
  };
}
