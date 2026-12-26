import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { ensureSchema } from "@/lib/db";
import { loadAnalytics } from "@/lib/analyticsServer";
import { filterLeads, funnel, kpStats, money, speed, toCsv, SOURCE_GROUPS, type Filters, type SourceGroup } from "@/lib/analytics";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// «Аналітика»: GET ?from=yyyy-mm-dd&to=yyyy-mm-dd&source=Контекст&manager=<userId | —>[&format=csv]
// The «Ліди і конверсії» tick opens it; money (spend, revenue) — only with a finance page too.
export async function GET(req: NextRequest) {
  const gate = await requireAccess("dash_leads");
  if ("error" in gate) return gate.error;
  await ensureSchema();
  const sp = req.nextUrl.searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const from = sp.get("from") ?? `${today.slice(0, 7)}-01`, to = sp.get("to") ?? today;
  if (!DAY_RE.test(from) || !DAY_RE.test(to) || from > to) return NextResponse.json({ error: "from / to: yyyy-mm-dd, from ≤ to" }, { status: 400 });
  const src = sp.get("source") ?? "";
  if (src && !(SOURCE_GROUPS as readonly string[]).includes(src)) return NextResponse.json({ error: "source: " + SOURCE_GROUPS.join(" | ") }, { status: 400 });
  const manager = (sp.get("manager") ?? "").slice(0, 64);
  const f: Filters = { from, to, source: src as SourceGroup | "", manager };

  const d = await loadAnalytics(gate.access, gate.settings, from, to);
  const leads = filterLeads(d.leads, f);
  const rows = funnel(leads);
  const m = d.money ? money(leads, d.leads, d.spend, d.payments, f) : null;
  const kp = kpStats(leads, d.kpPages, d.kpEvents);
  const sp2 = speed(leads, d.names);
  if (sp.get("format") === "csv") {
    return new NextResponse(toCsv(rows, m, kp, sp2), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="analytics-${from}_${to}.csv"`, "Cache-Control": "no-store" },
    });
  }
  // managers for the filter: whoever made a first contact in the period (+ «—» nobody yet)
  const managers = [...new Set(d.leads.filter((l) => l.createdAt.slice(0, 10) >= from && l.createdAt.slice(0, 10) <= to).map((l) => l.contactBy ?? "—"))]
    .map((id) => ({ id, name: id === "—" ? "Ще не звʼязались" : d.names[id] ?? "Невідомий" }));
  return NextResponse.json({ from, to, funnel: rows, money: m, kp, speed: sp2, managers }, { headers: { "Cache-Control": "no-store" } });
}
