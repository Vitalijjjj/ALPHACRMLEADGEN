// «Звідки лід» — server: recompute (after every GA4 sync: leads of the last 5 days + leads that have no row yet),
// a manager's manual choice (never overwritten), reads for the card / list / filter / report.
import { syncSourceFromChannels } from "@/lib/cardSimpleServer";
import { sourceFromManual } from "@/lib/cardSimple";
import { db, ensureSchema } from "@/lib/db";
import { ensureContextSchema } from "@/lib/contextSchema";
import { ensureLeadChannelSchema } from "@/lib/leadChannelSchema";
import { isSiteLead } from "@/lib/leadAttribution";
import { byMarks, leadChannel, manualChannel, sourceMismatch, sourcesForChannel, withInquiry, withSource, UNKNOWN_TYPE, type ChannelInfo } from "@/lib/leadChannel";

export const RECOMPUTE_DAYS = 5;
const MISSING_BATCH = 2000;

export async function ensureChannelTables() {
  await ensureSchema();
  await ensureContextSchema(); // LeadAttribution, GAdsDaily
  await ensureLeadChannelSchema();
}

type Row = { id: string; createdAt: Date; source: string | null; customFields: unknown };

/** LeadInquiry / InquiryAttribution are created lazily (only with the «leadDuplicates» switch) — they may not exist */
async function inquiriesExist(): Promise<boolean> {
  const r = await db.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('"LeadInquiry"')::text AS t`;
  return !!r[0]?.t;
}

/** the channel of each lead's LATEST inquiry that has technical marks / GA4 (by marks only — the inquiry's «Джерело» is ignored) */
export async function inquiryChannels(ids: string[], now = new Date()): Promise<Map<string, ChannelInfo>> {
  const out = new Map<string, ChannelInfo>();
  if (!ids.length || !(await inquiriesExist())) return out;
  const rows = await db.$queryRaw<{ leadId: string; at: Date; tech: unknown; level: number | null; sourceMedium: string | null; campaign: string | null; adsCampaignType: string | null; landingPage: string | null; device: string | null; city: string | null }[]>`
    SELECT i."leadId", i."at", i."tech", a."level", a."sourceMedium", a."campaign", a."adsCampaignType", a."landingPage", a."device", a."city"
    FROM "LeadInquiry" i LEFT JOIN "InquiryAttribution" a ON a."inquiryId" = i."id"
    WHERE i."leadId" = ANY(${ids}::text[]) AND (i."tech" <> '{}'::jsonb OR a."level" IN (1, 3))
    ORDER BY i."leadId", i."at" DESC`;
  for (const r of rows) {
    if (out.has(r.leadId)) continue; // already have a newer one with marks
    const cf = (r.tech && typeof r.tech === "object" ? r.tech : {}) as Record<string, unknown>;
    const attr = r.level == null ? null : { level: r.level, sourceMedium: r.sourceMedium ?? "", campaign: r.campaign ?? "", adsCampaignType: r.adsCampaignType ?? "", landingPage: r.landingPage ?? "", device: r.device ?? "", city: r.city ?? "" };
    const c = leadChannel({ createdAt: r.at, source: null, cf, attr, now });
    if (byMarks(c)) out.set(r.leadId, c);
  }
  return out;
}

/** computes the channel for `rows` (reads LeadAttribution + GAdsDaily in two queries) */
export async function computeChannels(rows: Row[], now = new Date()): Promise<Map<string, ChannelInfo>> {
  const ids = rows.map((r) => r.id);
  const cfOf = (r: Row) => (r.customFields && typeof r.customFields === "object" ? r.customFields : {}) as Record<string, unknown>;
  const cids = [...new Set(rows.map((r) => String(cfOf(r).campaignid ?? "").trim()).filter(Boolean))];
  const [attrs, gads] = await Promise.all([
    ids.length ? db.leadAttribution.findMany({ where: { leadId: { in: ids } } }) : [],
    // the latest non-empty name / channel of each campaign
    cids.length ? db.$queryRaw<{ campaignId: string; campaignName: string; channel: string }[]>`
      SELECT DISTINCT ON ("campaignId") "campaignId", "campaignName", "channel" FROM "GAdsDaily"
      WHERE "campaignId" = ANY(${cids}) ORDER BY "campaignId", ("channel" <> '') DESC, "date" DESC` : [],
  ]);
  const attrBy = new Map(attrs.map((a) => [a.leadId, a]));
  const gadsBy = new Map(gads.map((g) => [g.campaignId, g]));
  const inq = await inquiryChannels(ids, now);
  const out = new Map<string, ChannelInfo>();
  for (const r of rows) {
    const cf = cfOf(r);
    const tech = Object.fromEntries(Object.entries(cf).map(([k, v]) => [k, typeof v === "string" ? v : v == null ? null : String(v)]));
    const own = leadChannel({
      createdAt: r.createdAt, source: r.source, cf, now,
      attr: attrBy.get(r.id) ?? null,
      gads: gadsBy.get(String(cf.campaignid ?? "").trim()) ?? null,
      siteLead: isSiteLead({ id: r.id, createdAt: r.createdAt, source: r.source, tech }),
    });
    out.set(r.id, withInquiry(own, inq.get(r.id)).c); // no marks of its own → the latest repeat inquiry with marks
  }
  return out;
}

async function upsert(leadId: string, c: ChannelInfo) {
  await db.$executeRaw`
    INSERT INTO "LeadChannel" ("leadId","channel","campaignType","campaign","keyword","landing","device","city","sourceMedium","domain","certainty","labels","manual","computedAt")
    VALUES (${leadId}, ${c.channel}, ${c.campaignType}, ${c.campaign}, ${c.keyword}, ${c.landing}, ${c.device}, ${c.city}, ${c.sourceMedium}, ${c.domain}, ${c.certainty}, ${JSON.stringify(c.labels)}::jsonb, false, now())
    ON CONFLICT ("leadId") DO UPDATE SET
      "channel" = EXCLUDED."channel", "campaignType" = EXCLUDED."campaignType", "campaign" = EXCLUDED."campaign", "keyword" = EXCLUDED."keyword",
      "landing" = EXCLUDED."landing", "device" = EXCLUDED."device", "city" = EXCLUDED."city", "sourceMedium" = EXCLUDED."sourceMedium",
      "domain" = EXCLUDED."domain", "certainty" = EXCLUDED."certainty", "labels" = EXCLUDED."labels", "computedAt" = now()
    WHERE "LeadChannel"."manual" = false`; // a manager's choice is never overwritten
}

/** after a GA4 sync (and on demand): leads created in the last RECOMPUTE_DAYS days + up to MISSING_BATCH leads without a row */
export async function refreshLeadChannels(now = new Date(), opts: { days?: number } = {}): Promise<{ computed: number; skippedManual: number }> {
  await ensureChannelTables();
  const since = new Date(now.getTime() - (opts.days ?? RECOMPUTE_DAYS) * 86_400_000);
  const rows = await db.$queryRaw<(Row & { manual: boolean | null })[]>`
    (SELECT l."id", l."createdAt", l."source", l."customFields", c."manual" FROM "Lead" l LEFT JOIN "LeadChannel" c ON c."leadId" = l."id"
      WHERE l."createdAt" >= ${since})
    UNION
    (SELECT l."id", l."createdAt", l."source", l."customFields", NULL::boolean FROM "Lead" l LEFT JOIN "LeadChannel" c ON c."leadId" = l."id"
      WHERE c."leadId" IS NULL ORDER BY l."createdAt" DESC LIMIT ${MISSING_BATCH})`;
  // + leads with an inquiry that has marks (few): a repeat inquiry may give the channel — stored, so the filter «Канал» follows it
  if (await inquiriesExist()) {
    const seen = new Set(rows.map((r) => r.id));
    const more = await db.$queryRaw<(Row & { manual: boolean | null })[]>`
      SELECT l."id", l."createdAt", l."source", l."customFields", c."manual" FROM "Lead" l LEFT JOIN "LeadChannel" c ON c."leadId" = l."id"
      WHERE l."id" IN (SELECT "leadId" FROM "LeadInquiry" WHERE "tech" <> '{}'::jsonb OR "id" IN (SELECT "inquiryId" FROM "InquiryAttribution" WHERE "level" IN (1, 3)))`;
    for (const m of more) if (!seen.has(m.id)) rows.push(m);
  }
  const todo = rows.filter((r) => !r.manual);
  const channels = await computeChannels(todo, now);
  for (const r of todo) await upsert(r.id, channels.get(r.id)!);
  await syncSourceFromChannels(todo, channels); // only new leads (src_auto) — old ones keep their «Джерело»
  return { computed: todo.length, skippedManual: rows.length - todo.length };
}

/** a manager's choice; channel "" → back to automatic (recomputed now) */
export async function setManualChannel(leadId: string, channel: string, campaignType: string | undefined, by: string): Promise<boolean> {
  await ensureChannelTables();
  if (!channel) {
    await db.$executeRaw`UPDATE "LeadChannel" SET "manual" = false, "manualBy" = NULL WHERE "leadId" = ${leadId}`;
    const lead = await db.lead.findUnique({ where: { id: leadId }, select: { id: true, createdAt: true, source: true, customFields: true } });
    if (lead) await upsert(lead.id, (await computeChannels([lead])).get(lead.id)!);
    return true;
  }
  const m = manualChannel(channel, campaignType);
  if (!m) return false;
  await db.$executeRaw`
    INSERT INTO "LeadChannel" ("leadId","channel","campaignType","certainty","manual","manualBy","computedAt")
    VALUES (${leadId}, ${m.channel}, ${m.campaignType}, 'manual', true, ${by}, now())
    ON CONFLICT ("leadId") DO UPDATE SET "channel" = EXCLUDED."channel", "campaignType" = EXCLUDED."campaignType",
      "certainty" = 'manual', "manual" = true, "manualBy" = EXCLUDED."manualBy", "computedAt" = now()`;
  const src = sourceFromManual(m.channel); // «Звідки» by hand → «Джерело» follows it (reports / CPL read the source)
  if (src) await db.lead.updateMany({ where: { id: leadId, NOT: { source: src } }, data: { source: src } });
  return true;
}

/** recompute and store the channel of these leads (the card after a fresh GA4 match); a manual choice stays */
export async function refreshChannelsFor(ids: string[], now = new Date()): Promise<number> {
  if (!ids.length) return 0;
  await ensureChannelTables();
  const rows = await db.lead.findMany({ where: { id: { in: ids } }, select: { id: true, createdAt: true, source: true, customFields: true } });
  const got = await computeChannels(rows, now);
  for (const [id, c] of got) await upsert(id, c);
  return got.size;
}

export type StoredChannel = ChannelInfo & { manual: boolean; mismatch: string | null; repeat: string | null };
/** stored rows; a lead without one is computed on the fly (not stored here — the next refresh stores it).
 *  A stored «Невідомо» of a lead that has a «Джерело» is read as the channel from it («З джерела»);
 *  `mismatch` = the source when marks and source disagree (the list shows a small mark). */
export async function channelsFor(rows: Row[], now = new Date()): Promise<Record<string, StoredChannel>> {
  if (!rows.length) return {};
  await ensureChannelTables();
  const ids = rows.map((r) => r.id);
  const stored = await db.leadChannel.findMany({ where: { leadId: { in: ids } } });
  const out: Record<string, StoredChannel> = {};
  for (const s of stored) out[s.leadId] = { ...s, certainty: s.certainty as ChannelInfo["certainty"], labels: Array.isArray(s.labels) ? (s.labels as string[]) : [], mismatch: null, repeat: null };
  const missing = rows.filter((r) => !out[r.id]);
  if (missing.length) for (const [id, c] of await computeChannels(missing, now)) out[id] = { ...c, manual: false, mismatch: null, repeat: null };
  const inq = await inquiryChannels(ids, now).catch(() => new Map<string, ChannelInfo>());
  for (const r of rows) {
    const c = out[r.id];
    if (!c || c.manual) continue;
    const { c: s, repeat } = withInquiry(withSource(c, r.source), inq.get(r.id));
    out[r.id] = { ...s, mismatch: sourceMismatch(s, r.source), repeat };
  }
  return out;
}

/** ids for the list filter «Канал» / «Тип кампанії» — by the same rules as channelsFor:
 *  a stored row decided by marks / GA4 / by hand counts as it is; a lead with no marks (no row, «Невідомо», «Очікує GA4») and a «Джерело»
 *  counts by the channel of its source (Контекст / Сайт → Google Ads · тип невідомий …). A lead with neither — by its stored row only. */
export async function idsByChannel(channels: string[], types: string[]): Promise<string[]> {
  await ensureChannelTables();
  const srcs = [...new Set(channels.flatMap(sourcesForChannel))];
  // a source-made channel has a campaign type only for Google Ads (тип невідомий)
  const srcOk = !types.length || types.includes(UNKNOWN_TYPE);
  const srcFor = types.length ? (channels.length ? srcs.filter((s) => sourcesForChannel("Google Ads").includes(s)) : sourcesForChannel("Google Ads")) : srcs;
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT l."id" FROM "Lead" l LEFT JOIN "LeadChannel" c ON c."leadId" = l."id"
    WHERE (
      c."leadId" IS NOT NULL
      AND (c."manual" OR c."certainty" NOT IN ('unknown','pending') OR COALESCE(TRIM(l."source"), '') = '')
      AND (${channels.length === 0} OR c."channel" = ANY(${channels}))
      AND (${types.length === 0} OR c."campaignType" = ANY(${types}))
    ) OR (
      ${srcOk && srcFor.length > 0}
      AND (c."leadId" IS NULL OR (NOT c."manual" AND c."certainty" IN ('unknown','pending')))
      AND LOWER(TRIM(l."source")) = ANY(${srcFor.map((s) => s.toLowerCase())})
    )`;
  return rows.map((r) => r.id);
}
