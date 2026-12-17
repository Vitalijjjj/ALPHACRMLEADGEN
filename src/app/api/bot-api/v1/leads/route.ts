import { NextRequest, NextResponse } from "next/server";
import { gate, searchLeads } from "@/lib/botApiServer";
import { getCrmSettings } from "@/lib/crmSettingsServer";

// GET /api/bot-api/v1/leads?q=Олена | +380… | #123 — up to 20 leads
export async function GET(req: NextRequest) {
  const g = await gate(req); if (g) return g;
  const q = req.nextUrl.searchParams.get("q") ?? "";
  if (!q.trim()) return NextResponse.json({ error: "Вкажи q: імʼя, телефон або #номер" }, { status: 400 });
  return NextResponse.json({ leads: await searchLeads(q, await getCrmSettings()) });
}
