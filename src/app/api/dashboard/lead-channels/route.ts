import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireAccess } from "@/lib/accessServer";
import { db } from "@/lib/db";
import { statusMatchValues } from "@/lib/leadOptions";
import { KYIV_TZ, parseZoned } from "@/lib/tz";
import { channelReport, CERTAINTY, type Certainty } from "@/lib/leadChannel";
import { channelsFor, ensureChannelTables } from "@/lib/leadChannelServer";
import { submittedAtFor } from "@/lib/submittedAtServer";
import { fmtSubmitted } from "@/lib/submittedAt";

const csvCell = (v: unknown) => { const s = String(v ?? ""); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (rows: unknown[][]) => "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";

// «Ліди за каналами»: by week / month — leads and wins by channel and Google Ads campaign type, «Оцінка» and «Невідомо» counted apart.
// ?by=week|month&from=YYYY-MM-DD&to=YYYY-MM-DD[&format=csv|leads.csv] — the CSVs carry no names, phones or e-mails.
export async function GET(req: NextRequest) {
  const gate = await requireAccess("dash_leads");
  if ("error" in gate) return gate.error;
  const { settings: crm } = gate;
  await ensureChannelTables();
  const sp = req.nextUrl.searchParams;
  const by = sp.get("by") === "month" ? "month" : "week";
  const day = (k: string) => { const v = sp.get(k) ?? ""; return /^\d{4}-\d{2}-\d{2}$/.test(v) ? parseZoned(v, "00:00", KYIV_TZ) : null; };
  const toStart = day("to");
  const to = toStart ? new Date(toStart.getTime() + 86_400_000 - 1) : new Date(); // the whole last day (Kyiv)
  const from = day("from") ?? new Date(to.getTime() - (by === "month" ? 180 : 56) * 86_400_000);
  const payFunnels = crm.funnels.filter((f) => f.payments).map((f) => f.id);
  const notProjects: Prisma.LeadWhereInput = payFunnels.length ? { OR: [{ funnelId: null }, { funnelId: { notIn: payFunnels } }] } : {};
  const leads = await db.lead.findMany({
    where: { AND: [notProjects, { sourceLeadId: null }, { createdAt: { gte: from, lte: to } }] },
    select: { id: true, number: true, createdAt: true, status: true, source: true, sourceDetail: true, customFields: true },
    orderBy: { createdAt: "desc" },
  });
  const ch = await channelsFor(leads);
  const won = new Set(statusMatchValues("WON"));
  const items = leads.map((l) => ({ ...l, won: won.has(l.status), c: ch[l.id] }));

  if (sp.get("format") === "leads.csv") {
    const sub = await submittedAtFor(leads.map((l) => l.id)); // the CSV shows «Час заявки»; the report below still groups by createdAt
    const body = csv([
      ["Лід", "Час заявки (Київ)", "Час заявки відомий", "Створено", "Канал", "Тип кампанії", "Кампанія", "Ключове слово", "Лендинг", "Пристрій", "Місто", "Джерело / канал GA4", "Певність", "Мітки", "Вручну", "Виграш", "Джерело", "Деталі джерела", "Розбіжність з джерелом", "Повторно (канал звернення)"],
      ...items.map((i) => [i.number, fmtSubmitted(sub[i.id] ?? i.createdAt), sub[i.id] ? "так" : "ні (час створення)", i.createdAt.toISOString(), i.c.channel, i.c.campaignType, i.c.campaign, i.c.keyword, i.c.landing, i.c.device, i.c.city, i.c.sourceMedium, CERTAINTY[i.c.certainty as Certainty] ?? i.c.certainty, i.c.labels.join(" "), i.c.manual ? "так" : "", i.won ? "так" : "", i.source ?? "", i.sourceDetail ?? "", i.c.mismatch ? "так" : "", i.c.repeat ?? ""]),
    ]);
    return new NextResponse(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="lead-channels-leads.csv"` } });
  }
  const rows = channelReport(items.map((i) => ({ createdAt: i.createdAt, won: i.won, channel: i.c.channel, campaignType: i.c.campaignType, certainty: i.c.certainty })), by);
  if (sp.get("format") === "csv") {
    const body = csv([["Період", "Канал", "Тип кампанії", "Ліди", "Виграші", "з них Оцінка", "з них Невідомо"], ...rows.map((r) => [r.period, r.channel, r.campaignType, r.leads, r.wins, r.estimate, r.unknown])]);
    return new NextResponse(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="lead-channels-${by}.csv"` } });
  }
  return NextResponse.json({ by, from: from.toISOString(), to: to.toISOString(), rows, total: leads.length });
}
