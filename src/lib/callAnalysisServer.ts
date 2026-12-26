// AI analysis of a call — server. transcript.ready → the bot's outbox; the bot answers with POST /api/bot/conversations/{id}/analysis;
// the owner decides field by field in the card («Пропозиції AI»). Lazy table "CallAnalysis" (one row per call), nothing on existing tables.
import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { enqueue } from "@/lib/botOutboxServer";
import { getPeople, ownerOf } from "@/lib/botAuthServer";
import { appUrl, getOwnerBot, leadObj } from "@/lib/ownerBotServer";
import { recordAction } from "@/lib/leadActionsServer";
import { ensureVoiceSchema, getCall } from "@/lib/voiceServer";
import { ANALYSIS_FIELDS, FIELD_LABEL, FIELD_TARGET, columnValue, confirmedFacts, parseAnalysis, type Analysis, type AnalysisField, type Decisions } from "@/lib/callAnalysis";
import { TestEnvError, newTablesAllowed } from "@/lib/devDbGuard";
import { readSetting } from "@/lib/settingJsonServer";
import { KP_SETTING_KEY, kpLangOf, normalizeKp } from "@/lib/kp";
import { presetFor, presetTypeOf } from "@/lib/kpPresets";

let ready: Promise<void> | null = null;
export function ensureAnalysisSchema(): Promise<void> {
  if (!newTablesAllowed()) return Promise.reject(new TestEnvError());
  ready ??= (async () => {
    await ensureVoiceSchema();
    await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "CallAnalysis" (
      "id" TEXT PRIMARY KEY, "callId" TEXT NOT NULL UNIQUE REFERENCES "LeadCall"("id") ON DELETE CASCADE,
      "leadId" TEXT NOT NULL REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,
      "data" JSONB NOT NULL, "decisions" JSONB NOT NULL DEFAULT '{}', "warnings" JSONB NOT NULL DEFAULT '[]',
      "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "CallAnalysis_leadId_idx" ON "CallAnalysis" ("leadId", "createdAt")`);
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

/** the lead fields the bot gets together with the transcript */
const LEAD_CONTEXT = ["name", "projectName", "niche", "service", "budget", "amount", "currency", "siteStructure", "languages", "projectDeadline", "siteWhen", "geo", "comment"] as const;

/** a call got its transcript → event transcript.ready for the owner's bot (only when the bot events are on). Once per call. */
export async function onTranscriptReady(callId: string, now = new Date()): Promise<string | null> {
  const s = await getOwnerBot();
  if (!s.enabled) return null;
  const call = await getCall(callId);
  if (!call || call.status !== "done") return null;
  const lead = await db.lead.findUnique({ where: { id: call.leadId } });
  if (!lead) return null;
  const owner = ownerOf(await getPeople());
  const fields = Object.fromEntries(LEAD_CONTEXT.map((k) => [k, (lead as Record<string, unknown>)[k] ?? null]));
  // the «Шаблон КП» preset for this lead's site type and КП language: the AI keeps its tone and shape and fits it to the conversation
  const kpLang = kpLangOf(lead.customFields).lang;
  const kpType = presetTypeOf(String(lead.service ?? ""), String(lead.languages ?? "").split(/[^a-z]+/i).filter(Boolean));
  const preset = presetFor(kpType, kpLang, (await readSetting(KP_SETTING_KEY, normalizeKp)).template.presets);
  const kpPreset = preset ? { type: kpType, lang: kpLang, ...preset } : null;
  return enqueue("transcript.ready", {
    recipients: [owner], chatId: null, buttons: ["open"],
    lead: leadObj(lead, s), fields, kpPreset,
    call: { id: call.id, source: call.source, durationSec: call.durationSec, language: call.language, createdAt: call.createdAt.toISOString(), segments: call.segments ?? [], text: call.text ?? "" },
    answer: { method: "POST", path: `/api/bot/conversations/${call.id}/analysis`, url: `${appUrl()}/api/bot/conversations/${call.id}/analysis` },
  }, { dueAt: now, key: `transcript:${call.id}` });
}

export type AnalysisRow = { id: string; callId: string; leadId: string; data: Analysis; decisions: Decisions; warnings: string[]; createdAt: Date; updatedAt: Date };

/** the bot's answer. Repeating it replaces the suggestions; fields the owner already decided keep their decision. */
export async function saveAnalysis(callId: string, raw: unknown, now = new Date()) {
  await ensureAnalysisSchema();
  const call = await getCall(callId);
  if (!call) return { status: 404, error: "Розмову не знайдено" } as const;
  if (call.status !== "done") return { status: 409, error: "Транскрипт ще не готовий" } as const;
  const p = parseAnalysis(raw);
  if (!p.ok) return { status: 400, error: p.error } as const;
  const id = `an_${randomBytes(10).toString("hex")}`;
  const rows = await db.$queryRaw<{ id: string; inserted: boolean }[]>`INSERT INTO "CallAnalysis" ("id","callId","leadId","data","warnings","createdAt","updatedAt")
    VALUES (${id}, ${callId}, ${call.leadId}, ${JSON.stringify(p.data)}::jsonb, ${JSON.stringify(p.warnings)}::jsonb, ${now}, ${now})
    ON CONFLICT ("callId") DO UPDATE SET "data" = EXCLUDED."data", "warnings" = EXCLUDED."warnings", "updatedAt" = EXCLUDED."updatedAt"
    RETURNING "id", (xmax = 0) AS inserted`;
  if (rows[0]?.inserted) await db.activity.create({ data: { leadId: call.leadId, type: "NOTE", content: "AI-бот розібрав розмову — пропозиції в «Розмови» → «Пропозиції AI»" } });
  return { status: 200, id: rows[0].id, fields: Object.keys(p.data), warnings: p.warnings, replaced: !rows[0]?.inserted } as const;
}

export async function listAnalyses(leadId: string): Promise<AnalysisRow[]> {
  await ensureAnalysisSchema();
  return db.$queryRaw<AnalysisRow[]>`SELECT * FROM "CallAnalysis" WHERE "leadId" = ${leadId} ORDER BY "createdAt" DESC`;
}
export async function leadFacts(leadId: string) {
  return confirmedFacts(await listAnalyses(leadId));
}

/**
 * The owner's decision on one field. apply → the value (the edited one if given) goes where FIELD_TARGET says: a Lead column,
 * a «Наступний крок» task, a note — and is remembered as confirmed (the КП uses only confirmed fields). reject → remembered, nothing written.
 */
export async function decide(analysisId: string, field: string, action: string, value: unknown, userId: string | null, now = new Date()) {
  await ensureAnalysisSchema();
  if (!(ANALYSIS_FIELDS as readonly string[]).includes(field)) return { status: 400, error: "Невідоме поле" } as const;
  if (action !== "apply" && action !== "reject") return { status: 400, error: "action: apply | reject" } as const;
  const f = field as AnalysisField;
  const row = (await db.$queryRaw<AnalysisRow[]>`SELECT * FROM "CallAnalysis" WHERE "id" = ${analysisId}`)[0];
  if (!row) return { status: 404, error: "Розбір не знайдено" } as const;
  const v = value !== undefined && value !== null && value !== "" ? value : row.data[f];
  if (action === "apply" && (v == null || (Array.isArray(v) && !v.length))) return { status: 400, error: "Порожнє значення" } as const;
  const decisions: Decisions = { ...row.decisions, [f]: { state: action === "apply" ? "applied" : "rejected", ...(action === "apply" ? { value: v } : {}), at: now.toISOString(), by: userId } };
  let taskId: string | null = null;
  if (action === "apply") {
    const t = FIELD_TARGET[f];
    if (t.column) {
      const data: Record<string, unknown> = { [t.column]: columnValue(f, v) };
      if (f === "languages") data.hasExtraLang = (v as string[]).length > 1;
      await db.lead.update({ where: { id: row.leadId }, data });
    }
    if (t.task && row.decisions[f]?.state !== "applied") {
      const task = await db.task.create({ data: { title: String(v).slice(0, 200), leadId: row.leadId, deadline: new Date(now.getTime() + 86_400_000), description: "Наступний крок з AI-розбору розмови" } });
      taskId = task.id;
      await recordAction(row.leadId, "task", userId);
    }
    if (t.note) await db.activity.create({ data: { leadId: row.leadId, type: "NOTE", content: `Підсумок розмови (AI, підтверджено): ${String(v)}` } });
    else await db.activity.create({ data: { leadId: row.leadId, type: "NOTE", content: `AI-розбір → застосовано «${FIELD_LABEL[f]}»` } });
    if (!t.task) await recordAction(row.leadId, "comment", userId);
  }
  await db.$executeRaw`UPDATE "CallAnalysis" SET "decisions" = ${JSON.stringify(decisions)}::jsonb, "updatedAt" = ${now} WHERE "id" = ${analysisId}`;
  return { status: 200, decisions, taskId } as const;
}
