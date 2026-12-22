// «Що горить»: collects the data for the rules (CRM tables + the synced Google Sheets), thresholds, the daily Telegram message.
// Rules themselves: src/lib/adAlerts.ts (pure). Nothing here writes to the sheets or the cashflow.
import { FORM_FILLED } from "@/lib/leadIntake";
import { db, ensureSchema } from "@/lib/db";
import { ensureAdsSchema } from "@/lib/adsSchema";
import { ensureContextSchema } from "@/lib/contextSchema";
import { getCrmSettings } from "@/lib/crmSettingsServer";
import { getFx } from "@/lib/fxServer";
import { resolveStage, type CrmSettings } from "@/lib/crmSettings";
import { leadFacts } from "@/lib/leadFactsServer";
import { CONTEXT_LEAD_SOURCES } from "@/lib/adsContext";
import { FB_LEAD_SOURCES, bareName, nameKey } from "@/lib/adsFeed";
import { getFeedState } from "@/lib/adsFeedServer";
import { getGAdsFeedState, runGoogleAdsSync } from "@/lib/gadsFeedServer";
import { adsSheetId } from "@/lib/sheetsApi";
import { addDays, diffDays } from "@/lib/seo";
import { kyivToday } from "@/lib/site";
import { typeSlug } from "@/lib/paidTraffic";
import {
  ALERT_SETTINGS_KEY, evaluateAlerts, hasContact, normalizeAlertSettings, sendDecision, telegramText,
  type AlertData, type AlertItem, type AlertSettings, type Fresh, type GAd, type GChange, type GDay, type GLead, type GNegative, type GPage, type GTerm, type FbDay, type FbLeadRow,
} from "@/lib/adAlerts";

const STATE_KEY = "adAlertsState";
const dayDate = (k: string) => new Date(`${k}T00:00:00.000Z`);
const dayMs = 86_400_000;
const str = (v: unknown) => (v == null ? "" : String(v).trim());

export async function getAlertSettings(): Promise<AlertSettings> {
  const row = await db.setting.findUnique({ where: { key: ALERT_SETTINGS_KEY } });
  return normalizeAlertSettings(row?.value);
}
export async function saveAlertSettings(raw: unknown): Promise<AlertSettings> {
  const v = normalizeAlertSettings(raw);
  await db.setting.upsert({ where: { key: ALERT_SETTINGS_KEY }, create: { key: ALERT_SETTINGS_KEY, value: v as object }, update: { value: v as object } });
  return v;
}

export type AlertRunState = { runAt?: string; status?: "sent" | "not_configured" | "already" | "nothing" | "failed" | "manual"; sentDay?: string; sentAt?: string; sentCount?: number; error?: string };
export async function getAlertState(): Promise<AlertRunState> {
  const row = await db.setting.findUnique({ where: { key: STATE_KEY } });
  return (row?.value as AlertRunState) ?? {};
}
async function saveAlertState(s: AlertRunState) {
  await db.setting.upsert({ where: { key: STATE_KEY }, create: { key: STATE_KEY, value: s as object }, update: { value: s as object } });
}

/** Only these two variables — never the CRM's general Telegram bot (that one may be another chat's) */
export const alertTelegramConfigured = () => !!(process.env.ALERT_BOT_TOKEN?.trim() && process.env.ALERT_CHAT_ID?.trim());

// ── data ──

const LEAD_SELECT = {
  id: true, number: true, status: true, funnelId: true, closeReason: true, createdAt: true, lastContact: true, sourceDetail: true, customFields: true,
  activities: { select: { type: true, content: true, createdAt: true } },
} as const;
const cfOf = (l: { customFields: unknown }) => (l.customFields && typeof l.customFields === "object" ? (l.customFields as Record<string, unknown>) : {});

const NOT_SET = /^\(?(not set|direct|none|organic)\)?$/i;

async function googleData(now: Date, today: string, crm: CrmSettings): Promise<NonNullable<AlertData["google"]>> {
  await ensureContextSchema();
  const [daily, terms, audit, changes] = await Promise.all([
    db.gAdsDaily.findMany({ where: { date: { gte: dayDate(addDays(today, -8)) } } }),
    db.gAdsSearchTerm.findMany(),
    db.gAdsAudit.findMany({ where: { sheet: { in: ["GA аудит: сторінки", "GA аудит: оголошення", "GA аудит: мінус-слова"] } } }),
    db.gAdsChange.findMany({ where: { changedAt: { gte: new Date(now.getTime() - 60 * 3_600_000) } } }),
  ]);
  const gDaily: GDay[] = daily.map((r) => ({
    date: r.date.toISOString().slice(0, 10), campaignId: r.campaignId, campaign: r.campaignName, adgroup: r.adgroupName, keywordId: r.keywordId, keyword: r.keyword, matchType: r.matchType,
    spendUah: r.spendUah, conversions: r.conversions,
  }));
  const spend = daily.reduce((s, r) => s + r.spend, 0);
  const termRate = spend > 0 ? daily.reduce((s, r) => s + r.spendUah, 0) / spend : 1; // «Google запити» has no currency — the account's one
  const rowsOf = (sheet: string) => audit.filter((a) => a.sheet === sheet).map((a) => (a.data ?? {}) as Record<string, unknown>);

  // leads of the last 3 days (Kyiv) + today with their campaign
  const since = dayDate(addDays(today, -4));
  const leads = (await db.lead.findMany({ where: { source: { in: CONTEXT_LEAD_SOURCES, mode: "insensitive" }, createdAt: { gte: since } }, select: LEAD_SELECT }))
    .filter((l) => kyivToday(l.createdAt) >= addDays(today, -3));
  const attr = leads.length
    ? await db.$queryRaw<{ leadId: string; campaign: string }[]>`SELECT "leadId", "campaign" FROM "LeadAttribution" WHERE "leadId" = ANY(${leads.map((l) => l.id)}::text[])`
    : [];
  const byLead = new Map(attr.map((a) => [a.leadId, a.campaign]));
  const idToName = new Map(daily.map((r) => [r.campaignId, nameKey(r.campaignName)]));
  const gLeads: GLead[] = leads.map((l) => {
    const cf = cfOf(l);
    const raw = [byLead.get(l.id), str(cf.utm_campaign), str(l.sourceDetail)].map((x) => str(x)).find((x) => x && !NOT_SET.test(x)) ?? "";
    const key = idToName.get(raw) ?? nameKey(raw);
    const f = leadFacts(crm, { ...l, activities: l.activities.filter((a) => a.type === "STATUS_CHANGE") });
    return { number: l.number, campaign: key || null, targeted: f.targeted, active: !f.won && !f.notTarget && resolveStage(crm, l).stage.kind === "active" };
  });

  return {
    daily: gDaily,
    terms: terms.map<GTerm>((t) => ({ campaign: t.campaign, searchTerm: t.searchTerm, status: t.status, clicks: t.clicks, spend: t.spend, conversions: t.conversions })),
    termRate,
    negatives: rowsOf("GA аудит: мінус-слова").map<GNegative>((r) => ({ keyword: str(r.keyword), matchType: str(r.match_type), where: str(r.where) })),
    changes: changes.filter((c) => c.changedAt).map<GChange>((c) => ({ at: c.changedAt!, tool: c.tool, object: c.object, operation: c.operation, campaign: c.campaign })),
    pages: rowsOf("GA аудит: сторінки").map<GPage>((r) => ({ url: str(r.final_url), code: str(r.http_code), redirectTo: str(r.redirect_to) })),
    ads: rowsOf("GA аудит: оголошення").map<GAd>((r) => ({ campaign: str(r.campaign), adgroup: str(r.adgroup), adId: str(r.ad_id), status: str(r.status), approval: str(r.approval) })),
    leads: gLeads,
  };
}

async function fbData(today: string, crm: CrmSettings): Promise<NonNullable<AlertData["fb"]>> {
  await ensureAdsSchema();
  const [fx, ads, metaIds, state] = await Promise.all([
    getFx(),
    db.adDaily.findMany({ where: { date: { gte: dayDate(addDays(today, -8)) } } }),
    db.$queryRaw<{ id: string }[]>`SELECT id FROM "Lead" WHERE "customFields" ? 'meta_lead_id'`,
    getFeedState(),
  ]);
  const daily: FbDay[] = ads.map((r) => ({
    date: r.date.toISOString().slice(0, 10), campaignId: r.campaignId, campaign: r.campaignName.replace(/\s+/g, " ").trim(),
    spendUsd: r.currency === "USD" ? r.spend : r.spendUah / (fx.usdUah || 1), fbLeads: r.leads,
  }));
  const campOfAd = new Map(ads.map((r) => [r.adId, r.campaignId]));
  const campIds = new Set(ads.map((r) => r.campaignId));
  const byName = new Map(ads.map((r) => [bareName(r.campaignName), r.campaignId]));
  const leads = (await db.lead.findMany({
    where: { OR: [{ source: { in: FB_LEAD_SOURCES, mode: "insensitive" } }, { id: { in: metaIds.map((x) => x.id) } }], createdAt: { gte: dayDate(addDays(today, -8)) } },
    select: LEAD_SELECT,
  })).filter((l) => kyivToday(l.createdAt) >= addDays(today, -7));
  const fbLeads: FbLeadRow[] = leads.map((l) => {
    const cf = cfOf(l);
    const cid = str(cf.campaign_id);
    const campaignId = (cid && campIds.has(cid) ? cid : null) ?? campOfAd.get(str(cf.ad_id)) ?? byName.get(bareName(l.sourceDetail)) ?? null;
    const f = leadFacts(crm, { ...l, activities: l.activities.filter((a) => a.type === "STATUS_CHANGE") });
    return { number: l.number, day: kyivToday(l.createdAt), campaignId, targeted: f.targeted, active: !f.won && !f.notTarget && resolveStage(crm, l).stage.kind === "active" };
  });
  const orphans = (state?.fbLeads && !state.fbLeads.error ? state.fbLeads.orphans ?? [] : []).map((x) => ({ at: new Date(x) })).filter((o) => !isNaN(o.at.getTime()));
  // created by the sheet, never completed by the webhook (see completeMetaLead in leadIntakeServer.ts)
  const sheetOnly = await db.$queryRaw<{ number: number; createdAt: Date }[]>`
    SELECT "number", "createdAt" FROM "Lead"
    WHERE "customFields"->>'intake' = 'sheet' AND "customFields" ? 'meta_lead_id' AND NOT "customFields" ? ${FORM_FILLED}
      AND "createdAt" >= ${dayDate(addDays(today, -14))}`;
  return { daily, leads: fbLeads, orphans, sheetOnly };
}

/** leads on «Новий лід» / «Кваліфікація» of the main funnel, older than N hours and never touched by a manager */
async function unprocessedData(now: Date, crm: CrmSettings, hours: number, maxDays: number): Promise<AlertData["unprocessed"]> {
  const main = crm.funnels.find((f) => !f.payments) ?? crm.funnels[0];
  const rows = await db.lead.findMany({
    where: { createdAt: { gte: new Date(now.getTime() - maxDays * dayMs), lte: new Date(now.getTime() - hours * 3_600_000) } },
    select: LEAD_SELECT,
  });
  return rows
    .filter((l) => {
      if (l.funnelId && l.funnelId !== main?.id) return false;
      const s = resolveStage(crm, l).stage;
      const raw = s.id === "NEW_LEAD" || s.id === "QUALIFICATION" || /^(новий лід|кваліфікація)$/i.test(s.label.trim());
      return raw && s.kind === "active" && !hasContact(l);
    })
    .map((l) => ({ number: l.number, createdAt: l.createdAt }));
}

async function freshness(now: Date, today: string): Promise<Fresh[]> {
  const out: Fresh[] = [];
  if (!adsSheetId()) return [{ name: "Google-таблиця з рекламою", ageDays: null, error: "ADS_SHEET_ID не підключено" }];
  const dayAge = (d: Date | null | undefined) => (d ? diffDays(d.toISOString().slice(0, 10), today) : null);
  const stampAge = (d: Date | null | undefined) => (d ? Math.floor((now.getTime() - d.getTime()) / dayMs) : null);
  const [fbMax, gMax, termSnap, auditSnap, fb, g] = await Promise.all([
    db.adDaily.aggregate({ _max: { date: true } }),
    db.gAdsDaily.aggregate({ _max: { date: true } }),
    db.gAdsSearchTerm.aggregate({ _max: { snapshotAt: true } }),
    db.gAdsAudit.aggregate({ _max: { snapshotAt: true } }),
    getFeedState(),
    getGAdsFeedState(),
  ]);
  out.push({ name: "«FB → CRM» (витрати Meta)", ageDays: dayAge(fbMax._max.date), error: fb && !fb.ok ? fb.error : undefined });
  if (fb?.fbLeads?.error) out.push({ name: "«FB ліди → CRM»", ageDays: 0, error: fb.fbLeads.error });
  out.push({ name: "«Google → CRM» (витрати Google)", ageDays: dayAge(gMax._max.date) });
  out.push({ name: "«Google запити»", ageDays: stampAge(termSnap._max.snapshotAt) });
  out.push({ name: "«GA аудит: …»", ageDays: stampAge(auditSnap._max.snapshotAt) });
  if (g) {
    for (const [k, label] of [["daily", "«Google → CRM»"], ["terms", "«Google запити»"], ["changes", "«GA зміни»"], ["audit", "«GA аудит»"]] as const) {
      const e = g[k]?.error;
      if (e) out.push({ name: `Синк ${label}`, ageDays: 0, error: e });
    }
    if (g.error) out.push({ name: "Синк Google-аркушів", ageDays: 0, error: g.error });
  }
  return out;
}

export async function loadAlertData(now = new Date(), settings?: AlertSettings): Promise<AlertData> {
  await ensureSchema();
  const s = settings ?? (await getAlertSettings());
  const today = kyivToday(now);
  const crm = await getCrmSettings();
  const [google, fb, unprocessed, fresh] = await Promise.all([
    googleData(now, today, crm), fbData(today, crm), unprocessedData(now, crm, s.thresholds.unprocHours, s.thresholds.unprocMaxDays), freshness(now, today),
  ]);
  return {
    now, google, fb, unprocessed, fresh,
    campaignHref: { google: `/ads/${typeSlug("Контекст")}`, fb: `/ads/${typeSlug("Таргет")}` },
    leadHref: (n) => `/leads/${n}`,
  };
}

export async function computeAlerts(now = new Date()): Promise<{ items: AlertItem[]; settings: AlertSettings }> {
  const settings = await getAlertSettings();
  return { items: evaluateAlerts(await loadAlertData(now, settings), settings), settings };
}

// ── Telegram ──

function appUrl(): string {
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const url = (process.env.APP_URL || (prod ? `https://${prod}` : "")).replace(/\/+$/, "");
  return url.startsWith("https://") ? url : "";
}

async function sendAlertTelegram(text: string): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.ALERT_BOT_TOKEN?.trim(), chat = process.env.ALERT_CHAT_ID?.trim();
  if (!token || !chat) return { ok: false, error: "not_configured" };
  const url = appUrl();
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true,
        ...(url ? { reply_markup: { inline_keyboard: [[{ text: "Відкрити «Реклама»", url: `${url}/ads` }]] } } : {}),
      }),
    });
    if (res.ok) return { ok: true };
    const j = (await res.json().catch(() => ({}))) as { description?: string };
    return { ok: false, error: `Telegram ${res.status}${j.description ? `: ${j.description.slice(0, 120)}` : ""}` };
  } catch {
    return { ok: false, error: "Telegram недоступний (мережа)" };
  }
}

/**
 * The daily run. `send` — only the cron passes it. The message goes out once per Kyiv day, only if there is something to act on,
 * and only through ALERT_BOT_TOKEN / ALERT_CHAT_ID (not set → nothing is sent). A Telegram failure never fails the sync.
 */
export async function runDailyAlerts(opts: { send: boolean; now?: Date }): Promise<{ items: number; status: NonNullable<AlertRunState["status"]>; error?: string }> {
  const now = opts.now ?? new Date();
  const today = kyivToday(now);
  const { items } = await computeAlerts(now);
  const prev = await getAlertState();
  const state: AlertRunState = { ...prev, runAt: now.toISOString() };
  const decision = sendDecision({ send: opts.send, configured: alertTelegramConfigured(), sentDay: prev.sentDay, today, items });
  let status: NonNullable<AlertRunState["status"]> = decision === "send" ? "sent" : decision;
  if (decision === "send") {
    const r = await sendAlertTelegram(telegramText(items, today));
    status = r.ok ? "sent" : "failed";
    if (r.ok) { state.sentDay = today; state.sentAt = now.toISOString(); state.sentCount = items.filter((i) => i.tone !== "info").length; delete state.error; }
    else state.error = r.error;
  }
  if (opts.send) { state.status = status; await saveAlertState(state); }
  return { items: items.length, status, error: state.error };
}

/**
 * Step 2 of the daily pipeline (cron only): if step 1 had no time for the Google sheets today, catch them up (when this run
 * still has ≥ 30 s of its 60), then «Що горить» and the Telegram message. Never throws into the cron: errors are returned.
 */
export async function runAlertsStep(startedAt: number): Promise<{ googleCatchUp?: { ok: boolean; error?: string }; items: number; status: string; error?: string }> {
  const out: Awaited<ReturnType<typeof runAlertsStep>> = { items: 0, status: "failed" };
  const g = await getGAdsFeedState().catch(() => null);
  const doneToday = !!g && kyivToday(new Date(g.at)) === kyivToday();
  if (adsSheetId() && !doneToday && Date.now() - startedAt < 30_000) {
    out.googleCatchUp = await runGoogleAdsSync().then((r) => ({ ok: r.ok, error: r.error })).catch((e) => ({ ok: false, error: e instanceof Error ? e.message.slice(0, 200) : "помилка" }));
  }
  const r = await runDailyAlerts({ send: true });
  return { ...out, ...r };
}
