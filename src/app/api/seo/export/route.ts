import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { gscEndDay, pagesCsv, parseFilters, queriesCsv } from "@/lib/seo";
import { seoExportPages, seoExportQueries } from "@/lib/seoServer";

// «Експорт (CSV)» on the SEO page: ?kind=queries|pages + the page's filters (from, to, country, device, brand, q).
// Search Console aggregates only — no names, phones or e-mails (queries that look like contacts are dropped).
export async function GET(req: NextRequest) {
  const gate = await requireAccess("dash_seo");
  if ("error" in gate) return gate.error;
  const sp = new URL(req.url).searchParams;
  const f = parseFilters(sp, gscEndDay());
  const pages = sp.get("kind") === "pages";
  const body = pages ? pagesCsv(await seoExportPages(f)) : queriesCsv((await seoExportQueries(f)).rows);
  const name = `seo-${pages ? "pages" : "queries"}_${f.range.from}_${f.range.to}.csv`;
  return new NextResponse(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" } });
}
