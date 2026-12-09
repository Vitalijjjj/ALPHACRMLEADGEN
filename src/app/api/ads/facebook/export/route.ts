import { NextRequest, NextResponse } from "next/server";
import { getAccess, requireAccess } from "@/lib/accessServer";
import { getExportState, runAdsExport } from "@/lib/adsExportServer";
import { adsSheetId } from "@/lib/sheetsApi";

export const maxDuration = 60;

// «CRM → Facebook»: new lead events → the Google Sheet (append only, each lead × event once).
// Vercel cron: GET with `Authorization: Bearer $CRON_SECRET` runs the export once a day.
// The owner's «Вивантажити зараз»: POST. GET from a signed-in user with access to «Реклама» returns the last run's state.
const isCron = (req: NextRequest) => {
  const secret = process.env.CRON_SECRET;
  return !!secret && req.headers.get("authorization") === `Bearer ${secret}`;
};

async function run() {
  const r = await runAdsExport();
  return NextResponse.json(r, { status: r.ok ? 200 : r.error?.includes("не підключено") ? 400 : 502 });
}

export async function GET(req: NextRequest) {
  if (isCron(req)) return run();
  const gate = await requireAccess("ads");
  if ("error" in gate) return gate.error;
  return NextResponse.json({ configured: !!adsSheetId(), state: await getExportState() });
}

export async function POST(req: NextRequest) {
  if (!isCron(req) && !(await getAccess())?.owner) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return run();
}
