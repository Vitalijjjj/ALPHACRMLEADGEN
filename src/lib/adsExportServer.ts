// «CRM → Facebook»: appends new lead events to the sheet of ADS_SHEET_ID (daily cron / «Вивантажити зараз»).
// Every lead × event is written once: it is claimed in "AdsExport" first, then appended; if the append fails the claim is undone.
import { submittedAtFor } from "@/lib/submittedAtServer";
import { db } from "@/lib/db";
import { ensureAdsSchema } from "@/lib/adsSchema";
import { getCrmSettings, funnelWhere } from "@/lib/crmSettingsServer";
import { a1, adsSheetId, appendValues, ensureSheet, readValues, renameSheetWithHeader, sheetProps, writeValues } from "@/lib/sheetsApi";
import {
  EXPORT_COLUMNS, EXPORT_DAYS, EXPORT_SHEET, eventRow, leadEvents,
  type ExportEvent, type ExportLead, type ExportState, type LeadEvent,
} from "@/lib/adsExport";

const STATE_KEY = "adsExport";
const DEFAULT_SHEET = "Аркуш1";
const CHUNK = 2000;

export async function getExportState(): Promise<ExportState | null> {
  const row = await db.setting.findUnique({ where: { key: STATE_KEY } });
  return (row?.value as unknown as ExportState) ?? null;
}
async function saveState(s: ExportState) {
  await db.setting.upsert({ where: { key: STATE_KEY }, create: { key: STATE_KEY, value: s as object }, update: { value: s as object } });
}

/** The sheet exists and has the header. An empty «Аркуш1» is taken over (renamed) instead of adding a sheet. */
export async function ensureExportSheet(id: string): Promise<void> {
  const sheets = await sheetProps(id);
  if (!sheets.some((s) => s.title === EXPORT_SHEET)) {
    const def = sheets.find((s) => s.title === DEFAULT_SHEET);
    if (def && !(await readValues(id, a1(DEFAULT_SHEET, "A1:Z20"))).some((r) => r.some((c) => c !== "" && c != null))) {
      await renameSheetWithHeader(id, def.sheetId, EXPORT_SHEET, EXPORT_COLUMNS);
      return;
    }
    await ensureSheet(id, EXPORT_SHEET, EXPORT_COLUMNS);
    return;
  }
  const head = (await readValues(id, a1(EXPORT_SHEET, "A1:K1")))[0] ?? [];
  if (!head.some((c) => c !== "" && c != null)) await writeValues(id, a1(EXPORT_SHEET, "A1"), [[...EXPORT_COLUMNS]]);
}

/** Leads of the «Продажі» funnel (not created by a transfer) changed in the window, with their stage log. */
export async function exportCandidates(since: Date): Promise<ExportLead[]> {
  const crm = await getCrmSettings();
  const rows = await db.lead.findMany({
    where: { AND: [funnelWhere(crm, crm.funnels[0].id), { sourceLeadId: null }, { updatedAt: { gte: since } }] },
    select: {
      id: true, number: true, status: true, funnelId: true, closeReason: true, closedAt: true, createdAt: true, updatedAt: true,
      source: true, sourceDetail: true, phone: true, email: true, amount: true, currency: true, customFields: true,
      activities: { where: { OR: [{ content: { startsWith: "Статус змінено" } }, { content: { startsWith: "Лід створено" } }] }, select: { content: true, createdAt: true } },
    },
  });
  const sub = await submittedAtFor(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, submittedAt: sub[r.id] ?? null })); // replayStages ignores log lines that aren't stage changes
}

function tally(es: LeadEvent[]): Partial<Record<ExportEvent, number>> {
  const out: Partial<Record<ExportEvent, number>> = {};
  for (const e of es) out[e.event] = (out[e.event] ?? 0) + 1;
  return out;
}

export interface ExportResult {
  ok: boolean;
  appended: number;
  byEvent: Partial<Record<ExportEvent, number>>;
  error?: string;
  ms: number;
}

/**
 * Appends to «CRM → Facebook» every event of the last EXPORT_DAYS days that isn't exported yet.
 * Repeated runs append nothing new (lead id + event is the key). The sheet is never rewritten.
 */
export async function runAdsExport(now = new Date()): Promise<ExportResult> {
  const t0 = Date.now();
  const id = adsSheetId();
  const prev = await getExportState().catch(() => null);
  const finish = async (r: Omit<ExportResult, "ms">) => {
    const total = r.ok ? await db.adsExport.count() : prev?.total ?? 0;
    await saveState({ at: now.toISOString(), ok: r.ok, appended: r.appended, byEvent: r.byEvent, total, ...(r.error ? { error: r.error } : {}) });
    return { ...r, ms: Date.now() - t0 };
  };
  if (!id) return { ok: false, appended: 0, byEvent: {}, error: "Таблицю не підключено: потрібна змінна ADS_SHEET_ID", ms: 0 };
  await ensureAdsSchema();

  let claimed: LeadEvent[] = [];
  const done: LeadEvent[] = [];
  try {
    await ensureExportSheet(id);
    const since = new Date(now.getTime() - EXPORT_DAYS * 86_400_000);
    const crm = await getCrmSettings();
    const leads = await exportCandidates(since);
    const byId = new Map(leads.map((l) => [l.id, l]));
    const events = leads.flatMap((l) => leadEvents(crm, l)).filter((e) => e.time >= since && e.time <= now);
    if (events.length) {
      // claim: only rows inserted now are ours (a parallel run or an earlier run gets nothing back)
      const ins = await db.$queryRawUnsafe<{ leadId: string; event: string }[]>(
        `INSERT INTO "AdsExport" ("leadId","event","eventTime")
         SELECT * FROM UNNEST($1::text[], $2::text[], $3::timestamp[])
         ON CONFLICT ("leadId","event") DO NOTHING RETURNING "leadId","event"`,
        events.map((e) => e.leadId), events.map((e) => e.event), events.map((e) => e.time),
      );
      const got = new Set(ins.map((r) => `${r.leadId}|${r.event}`));
      claimed = events.filter((e) => got.has(`${e.leadId}|${e.event}`)).sort((a, b) => a.time.getTime() - b.time.getTime() || a.leadId.localeCompare(b.leadId));
    }
    // append in chunks; `claimed` keeps only what is not in the sheet yet (undone on failure)
    while (claimed.length) {
      const part = claimed.slice(0, CHUNK);
      await appendValues(id, a1(EXPORT_SHEET, "A1:K1"), part.map((e) => eventRow(crm, byId.get(e.leadId)!, e)));
      done.push(...part);
      claimed = claimed.slice(part.length);
    }
    return finish({ ok: true, appended: done.length, byEvent: tally(done) });
  } catch (e) {
    if (claimed.length) {
      await db.adsExport.deleteMany({ where: { OR: claimed.map((c) => ({ leadId: c.leadId, event: c.event })) } }).catch(() => {});
    }
    return finish({ ok: false, appended: done.length, byEvent: tally(done), error: e instanceof Error ? e.message : String(e) });
  }
}
