// Automatic lead intake: a form submission (Facebook Lead Ads via Make / Zapier / script, a site form…) → a CRM lead.
// Used by the webhook /api/leads/intake and by the «FB ліди → CRM» sheet import (leads nobody entered by hand).
import { db, ensureSchema } from "@/lib/db";
import { getCrmSettings } from "@/lib/crmSettingsServer";
import { activeStages, getFunnel } from "@/lib/crmSettings";
import { logCreation } from "@/lib/stageFlowServer";
import { syncStageTasks } from "@/lib/taskAutomationServer";
import { cleanPhone } from "@/lib/leadFilter";
import { normPhone } from "@/lib/adsExport";
import { FB_CAMPAIGN_MAP_KEY } from "@/lib/adsFeed";
import { sendTelegram } from "@/lib/telegram";
import { LEAD_DATE, LEAD_TIME, TECH_FIELDS, kyivDateTime } from "@/lib/leadIntake";
import { normSiteWhen } from "@/lib/leadOptions";
import { KYIV_TZ, parseZoned } from "@/lib/tz";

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
  | { ok: true; created: true; id: string; number: number }
  | { ok: true; created: false; id: string; number: number; reason: "site" | "meta" | "phone" }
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

type Existing = { id: string; budget: string | null; siteWhen: string | null; niche: string | null; customFields: unknown };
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
    ...(x.budget && !l.budget ? { budget: x.budget } : {}),
    ...(x.siteWhen && !l.siteWhen ? { siteWhen: x.siteWhen } : {}),
    ...(x.niche && !l.niche ? { niche: x.niche } : {}),
  };
}
const EXISTING = { id: true, number: true, phone: true, budget: true, siteWhen: true, niche: true, customFields: true, createdAt: true } as const;
const SAME_REQUEST_MS = 2 * 86_400_000; // a lead typed in by hand around the same time = this request, not a repeat

export async function intakeLead(x: IntakeInput, via: "webhook" | "sheet"): Promise<IntakeResult> {
  const phone = x.phone ? cleanPhone(x.phone) : "";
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
      if (l) await db.lead.update({ where: { id: l.id }, data: fillEmpty(l, x, tech) });
      return { ok: true, created: false, id: hit[0].id, number: hit[0].number, reason: "meta" };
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
  const status = activeStages(funnel)[0]?.id ?? "NEW_LEAD";
  const at = x.at ?? new Date();
  const when = kyivDateTime(at);
  const lead = await db.lead.create({
    data: {
      name: x.name?.trim() ?? "",
      phone: phone || null,
      email: email || null,
      telegram: x.telegram ? x.telegram.replace(/^@/, "").trim() || null : null,
      instagram: x.instagram ? x.instagram.replace(/^@/, "").trim() || null : null,
      comment: answersText(x.answers) || null,
      budget: x.budget || null,
      siteWhen: x.siteWhen || null,
      niche: x.niche || null,
      source,
      sourceDetail: detail ?? null,
      status,
      tags: [],
      usedServices: [],
      customFields: { ...tech, [LEAD_DATE]: when.date, [LEAD_TIME]: when.time },
      createdAt: at,
    },
  });
  await logCreation(db, settings, lead);
  try {
    await syncStageTasks(db, settings, lead);
  } catch (e) {
    console.error("intake: auto tasks", e);
  }
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  if (x.notify !== false) await sendTelegram(
    [`<b>Новий лід #${lead.number}</b> · ${esc(source)}${detail ? ` · ${esc(detail)}` : ""}`, x.name && esc(x.name), phone && esc(phone), email && esc(email)]
      .filter(Boolean).join("\n"),
  ).catch(() => false);
  return { ok: true, created: true, id: lead.id, number: lead.number };
}
