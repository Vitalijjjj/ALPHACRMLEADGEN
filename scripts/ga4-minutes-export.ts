// READ-ONLY: GA4 success_send_form by minute → CSV, through the existing ga4Api.ts (the service account comes from the environment —
// run it where GA4_PROPERTY_ID and GSC_SA_KEY / GSC_SA_FILE are set; nothing secret is printed).
// Run: npx tsx --tsconfig tsconfig.json scripts/ga4-minutes-export.ts ~/projects/google_ads/дані/ga4_заявки_по_хвилинах.csv [from=2026-09-01] [to=today]
// Prints: rows, events, (other) rows, thresholding, sampling, the property time zone.
import { writeFileSync } from "fs";
import { ga4Call, ga4PropertyId, pageReport, type ApiReport } from "@/lib/ga4Api";

const DIMS = ["dateHourMinute", "sessionCampaignName", "sessionSourceMedium", "pagePath", "deviceCategory", "city"];
type Meta = { dataLossFromOtherRow?: boolean; subjectToThresholding?: boolean; samplingMetadatas?: unknown[]; timeZone?: string };

async function main() {
  const [out, from = "2026-09-01", to = new Date().toISOString().slice(0, 10)] = process.argv.slice(2);
  if (!out) throw new Error("usage: ga4-minutes-export.ts <out.csv> [from] [to]");
  const property = ga4PropertyId();
  if (!property) throw new Error("GA4_PROPERTY_ID is not set");
  const metas: Meta[] = [];
  const rows = await pageReport(async (offset) => {
    const j = await ga4Call<ApiReport & { metadata?: Meta }>(`properties/${property}:runReport`, {
      method: "POST",
      body: JSON.stringify({
        dateRanges: [{ startDate: from, endDate: to }],
        dimensions: DIMS.map((name) => ({ name })),
        metrics: [{ name: "eventCount" }],
        dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "success_send_form" } } },
        orderBys: [{ dimension: { dimensionName: "dateHourMinute" } }],
        limit: 100_000, offset,
      }),
    });
    if (j.metadata) metas.push(j.metadata);
    return j;
  }, { dimensions: DIMS });
  const esc = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [[...DIMS, "eventCount"].join(",")];
  for (const r of rows) lines.push([...r.dims, String(r.mets[0] ?? 0)].map(esc).join(","));
  writeFileSync(out, lines.join("\n") + "\n", "utf8");
  console.log(JSON.stringify({
    rows: rows.length, events: rows.reduce((s, r) => s + (r.mets[0] ?? 0), 0), from, to,
    otherRows: rows.filter((r) => r.dims.includes("(other)")).length,
    dataLossFromOtherRow: metas.some((x) => x.dataLossFromOtherRow),
    subjectToThresholding: metas.some((x) => x.subjectToThresholding),
    sampled: metas.some((x) => Array.isArray(x.samplingMetadatas) && x.samplingMetadatas.length > 0),
    propertyTimeZone: metas[0]?.timeZone ?? null,
  }));
}
main().catch((e) => { console.error(String(e instanceof Error ? e.message : e).slice(0, 300)); process.exit(1); });
