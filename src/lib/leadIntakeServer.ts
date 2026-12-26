// Automatic lead intake: a form submission (Facebook Lead Ads via Make / Zapier / script, a site form…) → a CRM lead.
// Used by the webhook /api/leads/intake and by the «FB ліди → CRM» sheet import (leads nobody entered by hand).
import { SRC_AUTO } from "@/lib/cardSimple";
import { notifyOwnerNewLead } from "@/lib/ownerBotServer";
import { setSubmittedAt } from "@/lib/submittedAtServer";
import { db, ensureSchema } from "@/lib/db";
import { funnelWhere, getCrmSettings } from "@/lib/crmSettingsServer";
import { activeStages, getFunnel, resolveStage, type CrmSettings, type Funnel } from "@/lib/crmSettings";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { logCreation } from "@/lib/stageFlowServer";
import { syncStageTasks } from "@/lib/taskAutomationServer";
import { normalizePhoneField } from "@/lib/phone";
import { normPhone } from "@/lib/adsExport";
import { FB_CAMPAIGN_MAP_KEY } from "@/lib/adsFeed";
import { sendTelegram } from "@/lib/telegram";
import { FORM_FILLED, LEAD_DATE, LEAD_TIME, SITE_ANSWER_KEYS, TECH_FIELDS, kyivDateTime } from "@/lib/leadIntake";
import { normSiteWhen } from "@/lib/leadOptions";
import { KYIV_TZ, parseZoned } from "@/lib/tz";
import { budgetNote, parseBudget } from "@/lib/budgetAmount";
import { ensureDuplicatesSchema } from "@/lib/duplicatesSchema";
import { isDuplicatesEnabled, logDupFailure } from "@/lib/duplicatesServer";
import { contactKeys, decideDuplicate, inquiryNote, inquiryText, telegramLinkedNew, telegramNewLead, telegramRepeat, type DupLead } from "@/lib/leadDuplicates";

const DUP_DAYS = 30; // the same phone within 30 days → a repeat request on that lead, not a new lead

export interface IntakeInput {
  name?: string;
  phone?: string;
  email?: string;
  telegram?: string;
  instagram?: string;
  source?: string;
  sourceDetail?: string; // campaign name
  at?: Date; // when the request was made
  tech: Record<string, string>; // TECH_FIELDS values
  answers: [string, string][]; // other form answers → comment
  budget?: string;   // «Який у вас бюджет?» → Lead.budget
  siteWhen?: string; // «Коли потрібен сайт» → Lead.siteWhen
  niche?: string;    // «Який у вас бізнес» → Lead.niche
  notify?: boolean; // false → no Telegram message (the sender already notifies the team)
}

export type IntakeResult =
  /** linkedTo — switch on: a new lead of a person whose earlier lead is closed; it is linked to that lead (its number) */
  | { ok: true; created: true; id: string; number: number; linkedTo?: number }
  /** repeat — switch on: the request was added to the open lead as a repeat inquiry */
  | { ok: true; created: false; id: string; number: number; reason: "site" | "meta" | "phone" | "email"; repeat?: true }
  | { ok: false; error: string };

// ── payload → IntakeInput ──

const norm = (k: string) => k.trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/[«»"'`ʼ’]/g, "");
const ALIAS: Record<string, string[]> = {
  name: ["name", "full_name", "fullname", "client_name", "імя", "ім_я", "имя", "піб", "фио", "contact_name"],
  first_name: ["first_name", "firstname"],
  last_name: ["last_name", "lastname", "surname"],
  phone: ["phone", "phone_number", "phonenumber", "tel", "telephone", "mobile", "телефон", "номер", "номер_телефону"],
  email: ["email", "e_mail", "mail", "пошта"],
  telegram: ["telegram", "tg"],
  instagram: ["instagram", "inst", "ig"],
  source: ["source", "джерело"],
  campaign_name: ["campaign_name", "campaign", "кампанія"],
  at: ["created_time", "created_at", "createdat", "submitted_at", "time", "datetime", "timestamp", "date"],
  meta_lead_id: ["meta_lead_id", "leadgen_id", "lead_id", "fb_lead_id"],
  fb_form_id: ["fb_form_id", "form_id"],
  fb_platform: ["fb_platform", "platform"],
  page_url: ["page_url", "page", "url", "landing", "landing_url", "referer", "referrer"],
};
const SKIP = new Set(["key", "secret", "token", "notify", "is_organic", "is_test", "page_id", "page_name", "form_name", "comment_internal"]);
const TECH = new Set(TECH_FIELDS.map((f) => f.key));

function str(v: unknown): string {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join(", ");
  if (typeof v === "object") return "";
  return String(v).trim();
}

/** a request moment we accept: not in the future (5 min slack), not older than a year */
function plausible(d: Date | null | undefined): Date | undefined {
  if (!d || isNaN(d.getTime())) return undefined;
  const now = Date.now();
  return d.getTime() > now + 5 * 60_000 || d.getTime() < now - 365 * 86_400_000 ? undefined : d;
}

function parseAt(v: string): Date | undefined {
  if (!v) return undefined;
  const n = Number(v);
  const d = /^\d{10,13}$/.test(v) ? new Date(v.length === 10 ? n * 1000 : n) : new Date(v.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return plausible(d);
}

/** Any JSON / form body → IntakeInput. Accepts flat keys or Meta's field_data [{ name, values }]. */
export function parseIntake(body: Record<string, unknown>): IntakeInput {
  const flat: Record<string, string> = {};
  const order: string[] = [];
  const label: Record<string, string> = {}; // the question as written in the form
  const put = (k: string, v: unknown) => {
    const key = norm(k);
    const val = str(v);
    if (!key || !val || key in flat) return;
    flat[key] = val;
    label[key] = k.trim().replace(/_/g, " ");
    order.push(key);
  };
  for (const [k, v] of Object.entries(body)) {
    if (k === "field_data" && Array.isArray(v)) {
      for (const f of v as { name?: string; values?: unknown }[]) if (f?.name) put(f.name, f.values);
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) put(k2, v2);
    } else put(k, v);
  }
  const used = new Set<string>();
  const take = (field: string) => {
    for (const a of ALIAS[field] ?? [field]) if (flat[a]) { used.add(a); return flat[a]; }
    return "";
  };
  const name = take("name") || [take("first_name"), take("last_name")].filter(Boolean).join(" ");
  const tech: Record<string, string> = {};
  for (const f of TECH) {
    const v = take(f);
    if (v) tech[f] = v;
  }
  const campaign = take("campaign_name");
  // the site sends the request moment as lead_date + lead_time (Kyiv) — preferred over created_time when valid
  const ld = take("lead_date"), lt = take("lead_time");
  const siteAt = ld && lt ? plausible(parseZoned(ld, lt, KYIV_TZ)) : undefined;
  const input: IntakeInput = {
    name, phone: take("phone"), email: take("email"), telegram: take("telegram"), instagram: take("instagram"),
    source: take("source"), sourceDetail: campaign && !/^\d{5,25}$/.test(campaign) ? campaign : undefined,
    at: siteAt ?? parseAt(take("at")), tech, answers: [],
    notify: !["0", "false", "no"].includes(flat.notify ?? ""),
  };
  if (campaign && /^\d{5,25}$/.test(campaign) && !tech.campaign_id) tech.campaign_id = campaign;
  for (const k of order) {
    if (used.has(k) || SKIP.has(k) || TECH.has(k) || Object.values(ALIAS).some((a) => a.includes(k))) continue;
    // form questions that have their own card fields (the question wording varies from form to form)
    if (!input.budget && /бюджет|budget/.test(k)) { input.budget = flat[k].replace(/_/g, " "); continue; }
    if (!input.siteWhen && /коли|when|терм|строк/.test(k)) { input.siteWhen = normSiteWhen(flat[k]); continue; }
    if (!input.niche && /бізнес|бизнес|business|ніша|ниша|niche/.test(k)) { input.niche = flat[k].replace(/_/g, " "); continue; }
    input.answers.push([label[k], flat[k]]);
    // «Форма» / «Звідки на сайті» of the site form: the answer stays in the comment, a copy goes to tech for «Звідки»
    const copyKey = SITE_ANSWER_KEYS[k];
    if (copyKey && !tech[copyKey]) tech[copyKey] = flat[k];
  }
  return input;
}

// ── IntakeInput → lead ──

export function guessSource(x: IntakeInput): string {
  if (x.source) return x.source;
  const t = x.tech;
  if (t.gclid || t.gbraid || t.wbraid || /google/i.test(t.utm_source ?? "")) return "Контекст";
  return "Таргет";
}

async function campaignName(campaignId: string | undefined): Promise<string | undefined> {
  if (!campaignId) return undefined;
  const map = await db.setting.findUnique({ where: { key: FB_CAMPAIGN_MAP_KEY } });
  const id = (map?.value as Record<string, string> | null)?.[campaignId];
  if (id) {
    const c = await db.adCampaign.findUnique({ where: { id }, select: { name: true } });
    if (c?.name) return c.name;
  }
  const row = await db.$queryRaw<{ name: string | null }[]>`SELECT MAX("campaignName") AS name FROM "AdDaily" WHERE "campaignId" = ${campaignId}`.catch(() => []);
  return row[0]?.name ?? undefined;
}

const answersText = (a: [string, string][]) => a.map(([k, v]) => `${k}: ${v}`).join("\n");

type Existing = { id: string; name: string; amount: number | null; budget: string | null; siteWhen: string | null; niche: string | null; customFields: unknown };
/** «Сума» from the form's «Бюджет»: only when the lead has no amount and the budget is ONE number WITH a currency («200€»). */
function amountFromBudget(budget: string | undefined, amount: number | null): { amount: number; currency: string } | Record<string, never> {
  if (amount != null || !budget) return {};
  const p = parseBudget(budget);
  return p.kind === "single" ? { amount: p.amount, currency: p.currency } : {};
}
/** Fills what the lead doesn't have yet: form answers with own fields, tech fields, request date / time. Never overwrites. */
function fillEmpty(l: Existing, x: IntakeInput, tech: Record<string, string>) {
  const cf = (l.customFields && typeof l.customFields === "object" ? l.customFields : {}) as Record<string, unknown>;
  const next: Record<string, unknown> = { ...cf };
  for (const [k, v] of Object.entries(tech)) if (k !== "intake" && !cf[k]) next[k] = v;
  if (x.at && !cf[LEAD_DATE]) {
    const w = kyivDateTime(x.at);
    next[LEAD_DATE] = w.date;
    next[LEAD_TIME] = w.time;
  }
  return {
    customFields: next as object,
    ...(x.name?.trim() && !l.name.trim() ? { name: x.name.trim() } : {}),
    ...(x.budget && !l.budget ? { budget: x.budget } : {}),
    ...amountFromBudget(x.budget, l.amount),
    ...(x.siteWhen && !l.siteWhen ? { siteWhen: x.siteWhen } : {}),
    ...(x.niche && !l.niche ? { niche: x.niche } : {}),
  };
}
/**
 * The same Facebook lead again. A lead the «FB ліди → CRM» sheet created (no name, no answers — the sheet has only ids and the phone)
 * gets, once, from the webhook: the empty name / budget / «Сума» / «коли» / niche and ONE comment-feed note with the form answers.
 * Never overwrites; the marker FORM_FILLED keeps the note from being added twice.
 */
async function completeMetaLead(l: Existing, x: IntakeInput, tech: Record<string, string>, via: "webhook" | "sheet") {
  const cf = (l.customFields && typeof l.customFields === "object" ? l.customFields : {}) as Record<string, unknown>;
  const data = fillEmpty(l, x, tech);
  if (!(via === "webhook" && cf.intake === "sheet" && !cf[FORM_FILLED])) {
    await db.lead.update({ where: { id: l.id }, data });
    return;
  }
  const note = formNote(x);
  await db.$transaction([
    db.lead.update({ where: { id: l.id }, data: { ...data, customFields: { ...(data.customFields as Record<string, unknown>), [FORM_FILLED]: new Date().toISOString() } } }),
    ...(note ? [db.activity.create({ data: { leadId: l.id, type: "NOTE", content: note, createdAt: x.at ?? new Date() } })] : []),
  ]);
}
/** «Відповіді форми» for a lead the sheet created: name, budget, when, business, the other answers («Сума» itself comes from fillEmpty) */
export function formNote(x: IntakeInput): string {
  const lines = [
    x.name?.trim() && `Ім'я: ${x.name.trim()}`,
    x.budget?.trim() && `Бюджет: ${x.budget.trim()}`,
    x.siteWhen && `Коли потрібен сайт: ${x.siteWhen}`,
    x.niche && `Бізнес: ${x.niche}`,
    answersText(x.answers),
  ].filter(Boolean);
  return lines.length ? ["Відповіді з форми Meta (дописано з веб-хука):", ...lines].join("\n") : "";
}
const EXISTING = { id: true, name: true, number: true, phone: true, amount: true, budget: true, siteWhen: true, niche: true, customFields: true, createdAt: true } as const;
const SAME_REQUEST_MS = 2 * 86_400_000; // a lead typed in by hand around the same time = this request, not a repeat

export async function intakeLead(x: IntakeInput, via: "webhook" | "sheet"): Promise<IntakeResult> {
  const phone = x.phone ? normalizePhoneField(x.phone) : "";
  const pNorm = normPhone(phone);
  const email = x.email?.includes("@") ? x.email.trim().toLowerCase() : "";
  if (!pNorm && !email && !x.telegram && !x.instagram && !x.name) return { ok: false, error: "Немає ні телефону, ні email, ні імені" };
  await ensureSchema();

  const tech: Record<string, string> = { ...x.tech, intake: via };
  const source = guessSource(x);
  const detail = x.sourceDetail || (source === "Таргет" ? await campaignName(tech.campaign_id) : undefined) || tech.utm_campaign || undefined;

  // 0) the same site request again (form retry / resend) → the same lead, nothing new
  if (tech.site_lead_id) {
    const hit = await db.$queryRaw<{ id: string; number: number }[]>`
      SELECT id, number FROM "Lead" WHERE "customFields"->>'site_lead_id' = ${tech.site_lead_id} LIMIT 1`;
    if (hit[0]) {
      const l = await db.lead.findUnique({ where: { id: hit[0].id }, select: EXISTING });
      if (l) await db.lead.update({ where: { id: l.id }, data: fillEmpty(l, x, tech) });
      return { ok: true, created: false, id: hit[0].id, number: hit[0].number, reason: "site" };
    }
  }

  // 1) the same Facebook lead again (webhook retry, the sheet after the webhook) → nothing new
  if (tech.meta_lead_id) {
    const hit = await db.$queryRaw<{ id: string; number: number }[]>`
      SELECT id, number FROM "Lead" WHERE "customFields"->>'meta_lead_id' = ${tech.meta_lead_id} LIMIT 1`;
    if (hit[0]) {
      const l = await db.lead.findUnique({ where: { id: hit[0].id }, select: EXISTING });
      if (l) await completeMetaLead(l, x, tech, via);
      return { ok: true, created: false, id: hit[0].id, number: hit[0].number, reason: "meta" };
    }
  }

  // 1b) switch on: recognise the person by phone / e-mail (no day limit) — any failure falls back to the old way below, the request is never lost
  const base: Base = { phone, email, tech, source, detail, via };
  if (await isDuplicatesEnabled()) {
    let dup: DupOutcome | null = null;
    try {
      dup = await intakeWithDuplicates(x, base);
    } catch (e) {
      await logDupFailure("intake", e);
    }
    if (dup) {
      await dup.after?.().catch(() => null); // after the commit: never turns a stored request into an error
      return dup.result;
    }
  }

  // 2) the same phone within 30 days → a repeat request on that lead
  if (pNorm) {
    const since = new Date(Date.now() - DUP_DAYS * 86_400_000);
    const recent = await db.lead.findMany({ where: { phone: { not: null }, createdAt: { gte: since } }, select: EXISTING, orderBy: { createdAt: "desc" } });
    const same = recent.find((l) => (l.phone ?? "").split(/[,;/\n]/).some((p) => normPhone(p) === pNorm));
    if (same) {
      const cf = (same.customFields && typeof same.customFields === "object" ? same.customFields : {}) as Record<string, unknown>;
      // typed in by hand from this very request (no Facebook id yet, created around the request) → just complete it
      const at = (x.at ?? new Date()).getTime();
      if (tech.meta_lead_id && !cf.meta_lead_id && Math.abs(same.createdAt.getTime() - at) <= SAME_REQUEST_MS) {
        await db.lead.update({ where: { id: same.id }, data: fillEmpty(same, x, tech) });
        return { ok: true, created: false, id: same.id, number: same.number, reason: "meta" };
      }
      const when = kyivDateTime(x.at ?? new Date());
      await db.$transaction([
        db.lead.update({ where: { id: same.id }, data: fillEmpty(same, x, tech) }),
        db.activity.create({
          data: {
            leadId: same.id, type: "NOTE",
            content: [`Повторна заявка ${when.date.split("-").reverse().join(".")} ${when.time} (${source}${detail ? ` · ${detail}` : ""})`, x.name && `Ім'я: ${x.name}`, x.budget && `Бюджет: ${x.budget}`, x.siteWhen && `Коли потрібен сайт: ${x.siteWhen}`, answersText(x.answers)].filter(Boolean).join("\n"),
          },
        }),
      ]);
      return { ok: true, created: false, id: same.id, number: same.number, reason: "phone" };
    }
  }

  // 3) a new lead on the first stage of the first funnel
  const settings = await getCrmSettings();
  const funnel = getFunnel(settings, null);
  const lead = await createLeadRow(db, settings, funnel, x, base);
  try {
    await syncStageTasks(db, settings, lead);
  } catch (e) {
    console.error("intake: auto tasks", e);
  }
  if (x.notify !== false) {
    await sendTelegram(telegramNewLead(lead.number, source, detail, { name: x.name, phone, email })).catch(() => false);
    await notifyOwnerNewLead({ number: lead.number, name: x.name ?? "", phone: phone || null, from: [source, detail].filter(Boolean).join(" · ") });
  }
  return { ok: true, created: true, id: lead.id, number: lead.number };
}

type Base = { phone: string; email: string; tech: Record<string, string>; source: string; detail?: string; via: "webhook" | "sheet" };
type Client = typeof db | Prisma.TransactionClient;

/** The new lead on the first stage of the first funnel (shared by the old path — with `db` — and the duplicate path — with its transaction) */
async function createLeadRow(client: Client, settings: CrmSettings, funnel: Funnel, x: IntakeInput, b: Base) {
  const status = activeStages(funnel)[0]?.id ?? "NEW_LEAD";
  const at = x.at ?? new Date();
  const when = kyivDateTime(at);
  const lead = await client.lead.create({
    data: {
      name: x.name?.trim() ?? "",
      phone: b.phone || null,
      email: b.email || null,
      telegram: x.telegram ? x.telegram.replace(/^@/, "").trim() || null : null,
      instagram: x.instagram ? x.instagram.replace(/^@/, "").trim() || null : null,
      comment: null, // the form answers go to the comment feed (below), not to a separate «Коментар» field
      budget: x.budget || null,
      ...amountFromBudget(x.budget, null),
      siteWhen: x.siteWhen || null,
      niche: x.niche || null,
      source: b.source,
      sourceDetail: b.detail ?? null,
      status,
      tags: [],
      usedServices: [],
      customFields: { ...b.tech, [LEAD_DATE]: when.date, [LEAD_TIME]: when.time, [SRC_AUTO]: "1" }, // src_auto: «Джерело» follows «Звідки»
      createdAt: at,
    },
  });
  await setSubmittedAt(lead.id, at, client); // «Час заявки»: the same moment as lead_date + lead_time (repeat requests never move it)
  await logCreation(client, settings, lead);
  const text = answersText(x.answers);
  if (text) await client.activity.create({ data: { leadId: lead.id, type: "NOTE", content: text, createdAt: at } });
  // the budget text always goes to the history; «Сума» was filled from it only when it is one number with a currency
  if (x.budget?.trim()) {
    const p = parseBudget(x.budget);
    await client.activity.create({ data: { leadId: lead.id, type: "NOTE", content: budgetNote(x.budget, p, p.kind === "single") } });
  }
  return lead;
}

// ── duplicate recognition (only with the switch on — see duplicatesServer.ts) ──

type DupOutcome = { result: IntakeResult; after?: () => Promise<void> };
const LEAD_SEL = { ...EXISTING, email: true, status: true, funnelId: true, closeReason: true, links: true } as const;

/** one row of LeadInquiry; false = the same site / Facebook request is already stored (a retry) */
async function insertInquiry(tx: Prisma.TransactionClient, o: { leadId: string; kind: "initial" | "repeat"; at: Date; x: IntakeInput; b: Base }): Promise<boolean> {
  const n = await tx.$executeRaw`
    INSERT INTO "LeadInquiry" ("id", "leadId", "kind", "at", "source", "sourceDetail", "siteLeadId", "metaLeadId", "tech", "text", "via")
    VALUES (${randomUUID()}, ${o.leadId}, ${o.kind}, ${o.at}, ${o.b.source}, ${o.b.detail ?? null}, ${o.b.tech.site_lead_id ?? ""}, ${o.b.tech.meta_lead_id ?? ""},
            ${JSON.stringify(o.b.tech)}::jsonb, ${inquiryText({ name: o.x.name, budget: o.x.budget, siteWhen: o.x.siteWhen, answers: o.x.answers })}, ${o.b.via})
    ON CONFLICT DO NOTHING`;
  return n === 1;
}

/**
 * Same normalised phone / e-mail (no day limit), same funnel only:
 *  · the person has a lead in work → the request is added to it as a repeat inquiry (stage unchanged, history entry, «Повторна заявка до ліда #N»);
 *  · only closed leads («Виграш» / «Програш») → a NEW lead, linked to the freshest of them;
 *  · nobody → a new lead.
 * Search + write run in ONE transaction under an advisory lock on the phone / e-mail, so two identical requests at once cannot make two leads.
 * Returns null when it does not apply (the first funnel has payments). Throws on any failure — the caller falls back to the old path.
 */
async function intakeWithDuplicates(x: IntakeInput, b: Base): Promise<DupOutcome | null> {
  await ensureDuplicatesSchema();
  const settings = await getCrmSettings();
  const funnel = getFunnel(settings, null);
  if (funnel.payments) return null; // «Операційка» is never touched
  const keys = contactKeys({ phone: b.phone, email: b.email });
  const lockKeys = [...keys.phones.map((p) => `ph:${p}`), ...(keys.email ? [`em:${keys.email}`] : [])].sort();
  const at = x.at ?? new Date();
  const sid = b.tech.site_lead_id ?? "", mid = b.tech.meta_lead_id ?? "";
  const who = { name: x.name, phone: b.phone, email: b.email };
  const notify = x.notify !== false;

  const out = await db.$transaction(async (tx): Promise<DupOutcome & { lead?: { id: string; status: string; funnelId: string | null; number: number } }> => {
    for (const k of lockKeys) await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${k}))::text AS "lock"`; // ::text — Prisma cannot read a void column

    // the same request again (retry / resend) → nothing new
    if (sid || mid) {
      const hit = await tx.$queryRaw<{ id: string; number: number }[]>`
        SELECT l."id", l."number" FROM "LeadInquiry" i JOIN "Lead" l ON l."id" = i."leadId"
        WHERE (${sid} <> '' AND i."siteLeadId" = ${sid}) OR (${mid} <> '' AND i."metaLeadId" = ${mid}) LIMIT 1`;
      if (hit[0]) return { result: { ok: true, created: false, id: hit[0].id, number: hit[0].number, reason: sid ? "site" : "meta" } };
    }

    const rows = await tx.lead.findMany({ where: { AND: [funnelWhere(settings, funnel.id), { OR: [{ phone: { not: null } }, { email: { not: null } }] }] }, select: LEAD_SEL });
    const last = await tx.$queryRaw<{ leadId: string; at: Date }[]>`SELECT "leadId", MAX("at") AS "at" FROM "LeadInquiry" WHERE "kind" = 'repeat' GROUP BY "leadId"`;
    const lastBy = new Map(last.map((r) => [r.leadId, r.at]));
    const candidates: DupLead[] = rows.map((l) => ({
      id: l.id, number: l.number, funnelId: l.funnelId, phone: l.phone, email: l.email, kind: resolveStage(settings, l).stage.kind, createdAt: l.createdAt, lastInquiryAt: lastBy.get(l.id) ?? null,
    }));
    const decision = decideDuplicate(keys, candidates, { funnelId: null, firstFunnelId: funnel.id });

    if (decision.action === "repeat") {
      const same = rows.find((l) => l.id === decision.leadId)!;
      const cf = (same.customFields && typeof same.customFields === "object" ? same.customFields : {}) as Record<string, unknown>;
      // typed in by hand from this very request (no Facebook id yet, created around the request) → just complete it
      if (b.tech.meta_lead_id && !cf.meta_lead_id && Math.abs(same.createdAt.getTime() - at.getTime()) <= SAME_REQUEST_MS) {
        await tx.lead.update({ where: { id: same.id }, data: fillEmpty(same, x, b.tech) });
        return { result: { ok: true, created: false, id: same.id, number: same.number, reason: "meta" } };
      }
      if (!(await insertInquiry(tx, { leadId: same.id, kind: "repeat", at, x, b }))) return { result: { ok: true, created: false, id: same.id, number: same.number, reason: sid ? "site" : "meta" } };
      const when = kyivDateTime(at);
      await tx.lead.update({ where: { id: same.id }, data: fillEmpty(same, x, b.tech) });
      await tx.activity.create({
        data: { leadId: same.id, type: "NOTE", content: inquiryNote({ date: when.date, time: when.time, source: b.source, detail: b.detail, name: x.name, budget: x.budget, siteWhen: x.siteWhen, answers: x.answers }) },
      });
      return {
        result: { ok: true, created: false, id: same.id, number: same.number, reason: decision.by, repeat: true },
        after: async () => {
          if (!notify) return;
          await sendTelegram(telegramRepeat(same.number, b.source, b.detail, who)).catch(() => false);
          await notifyOwnerNewLead({ number: same.number, name: x.name ?? "", phone: b.phone || null, from: [b.source, b.detail].filter(Boolean).join(" · ") }, same.number);
        },
      };
    }

    const lead = await createLeadRow(tx, settings, funnel, x, b);
    await insertInquiry(tx, { leadId: lead.id, kind: "initial", at, x, b });
    if (decision.action === "linked_new") {
      await tx.$executeRaw`INSERT INTO "LeadRelation" ("id", "leadId", "mainId", "kind", "by") VALUES (${randomUUID()}, ${lead.id}, ${decision.relatedId}, ${decision.kind}, 'auto') ON CONFLICT DO NOTHING`;
      // the existing «Пов'язані угоди» (both sides) shows the link right away
      await tx.lead.update({ where: { id: lead.id }, data: { links: { push: decision.relatedId } } });
      await tx.lead.update({ where: { id: decision.relatedId }, data: { links: { push: lead.id } } });
    }
    const linkedTo = decision.action === "linked_new" ? decision.number : undefined;
    return {
      result: { ok: true, created: true, id: lead.id, number: lead.number, ...(linkedTo ? { linkedTo } : {}) },
      lead,
      after: async () => {
        try { await syncStageTasks(db, settings, lead); } catch (e) { console.error("intake: auto tasks", e); }
        if (notify) {
          await sendTelegram(linkedTo ? telegramLinkedNew(lead.number, linkedTo, b.source, b.detail, who) : telegramNewLead(lead.number, b.source, b.detail, who)).catch(() => false);
          await notifyOwnerNewLead({ number: lead.number, name: x.name ?? "", phone: b.phone || null, from: [b.source, b.detail].filter(Boolean).join(" · ") });
        }
      },
    };
  }, { timeout: 20_000, maxWait: 10_000 });
  return out;
}
