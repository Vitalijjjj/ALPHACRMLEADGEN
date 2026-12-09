import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { parseSiteRange } from "@/lib/site";
import { clarityReport } from "@/lib/clarityServer";

// «Дашборд → Сайт → Поведінка (Clarity)»: pages × behaviour for the period (?from&to, optional ?device=mobile|pc|tablet)
export async function GET(req: NextRequest) {
  const gate = await requireAccess("dash_site");
  if ("error" in gate) return gate.error;
  const sp = new URL(req.url).searchParams;
  const device = sp.get("device")?.trim().toLowerCase().slice(0, 40) || null;
  return NextResponse.json(await clarityReport(parseSiteRange(sp), device));
}
