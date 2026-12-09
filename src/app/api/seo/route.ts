import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { gscEndDay, parseFilters } from "@/lib/seo";
import { seoReport } from "@/lib/seoServer";

// «Дашборд → SEO»: the Search Console report for the chosen period / filters + «Ключові запити».
export async function GET(req: NextRequest) {
  const gate = await requireAccess("dash_seo");
  if ("error" in gate) return gate.error;
  const f = parseFilters(new URL(req.url).searchParams, gscEndDay());
  return NextResponse.json(await seoReport(f));
}
