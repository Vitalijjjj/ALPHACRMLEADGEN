import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { parseSiteRange } from "@/lib/site";
import { siteReport } from "@/lib/siteServer";

// «Дашборд → Сайт»: the GA4 report for the chosen period + CRM leads from the site for the same days.
export async function GET(req: NextRequest) {
  const gate = await requireAccess("dash_site");
  if ("error" in gate) return gate.error;
  return NextResponse.json(await siteReport(parseSiteRange(new URL(req.url).searchParams)));
}
