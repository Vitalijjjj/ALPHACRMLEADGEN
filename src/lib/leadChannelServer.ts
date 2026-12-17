// «Звідки лід» — server: recompute (after every GA4 sync: leads of the last 5 days + leads that have no row yet),
// a manager's manual choice (never overwritten), reads for the card / list / filter / report.
import { syncSourceFromChannels } from "@/lib/cardSimpleServer";
import { sourceFromManual } from "@/lib/cardSimple";
import { db, ensureSchema } from "@/lib/db";
import { ensureContextSchema } from "@/lib/contextSchema";
import { ensureLeadChannelSchema } from "@/lib/leadChannelSchema";
import { isSiteLead } from "@/lib/leadAttribution";
import { leadChannel, manualChannel, type ChannelInfo } from "@/lib/leadChannel";

export const RECOMPUTE_DAYS = 5;
const MISSING_BATCH = 2000;

export async function ensureChannelTables() {
  await ensureSchema();
  await ensureContextSchema(); // LeadAttribution, GAdsDaily
  await ensureLeadChannelSchema();
}

type Row = { id: string; createdAt: Date; source: string | null; customFields: unknown };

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
  const out = new Map<string, ChannelInfo>();
  for (const r of rows) {
    const cf = cfOf(r);
    const tech = Object.fromEntries(Object.entries(cf).map(([k, v]) => [k, typeof v === "string" ? v : v == null ? null : String(v)]));
    out.set(r.id, leadChannel({
      createdAt: r.createdAt, source: r.source, cf, now,
      attr: attrBy.get(r.id) ?? null,
      gads: gadsBy.get(String(cf.campaignid ?? "").trim()) ?? null,
      siteLead: isSiteLead({ id: r.id, createdAt: r.createdAt, source: r.source, tech }),
    }));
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

export type StoredChannel = ChannelInfo & { manual: boolean };
/** stored rows; a lead without one is computed on the fly (not stored here — the next refresh stores it) */
export async function channelsFor(rows: Row[], now = new Date()): Promise<Record<string, StoredChannel>> {
  if (!rows.length) return {};
  await ensureChannelTables();
  const ids = rows.map((r) => r.id);
  const stored = await db.leadChannel.findMany({ where: { leadId: { in: ids } } });
  const out: Record<string, StoredChannel> = {};
  for (const s of stored) out[s.leadId] = { ...s, certainty: s.certainty as ChannelInfo["certainty"], channel: s.channel as ChannelInfo["channel"], labels: Array.isArray(s.labels) ? (s.labels as string[]) : [] };
  const missing = rows.filter((r) => !out[r.id]);
  if (missing.length) for (const [id, c] of await computeChannels(missing, now)) out[id] = { ...c, manual: false };
  return out;
}

/** ids for the list filter «Канал» / «Тип кампанії» (stored rows only; refresh fills the rest) */
export async function idsByChannel(channels: string[], types: string[]): Promise<string[]> {
  await ensureChannelTables();
  const rows = await db.leadChannel.findMany({
    where: { ...(channels.length ? { channel: { in: channels } } : {}), ...(types.length ? { campaignType: { in: types } } : {}) },
    select: { leadId: true },
  });
  return rows.map((r) => r.leadId);
}
