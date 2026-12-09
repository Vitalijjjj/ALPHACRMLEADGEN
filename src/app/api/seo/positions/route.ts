import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { isDayKey, kyivToday, parsePosition } from "@/lib/seo";
import { SeoError, addQuery, positionRows, savePositions } from "@/lib/seoServer";

// Manual positions: tracked queries (GET), a new query (POST { query, page?, note? }),
// «Внести позиції» (PUT { date, values: { [queryId]: "3" | "-" | "" } }) — all-or-nothing.
export async function GET(req: NextRequest) {
  const gate = await requireAccess("dash_seo");
  if ("error" in gate) return gate.error;
  return NextResponse.json(await positionRows(new URL(req.url).searchParams.get("all") === "1"));
}

export async function POST(req: NextRequest) {
  const gate = await requireAccess("dash_seo");
  if ("error" in gate) return gate.error;
  const { query, page, note } = await req.json();
  try {
    const q = await addQuery(String(query ?? ""), page ?? null, note ?? null);
    return NextResponse.json(q, { status: 201 });
  } catch (e) {
    if (e instanceof SeoError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}

export async function PUT(req: NextRequest) {
  const gate = await requireAccess("dash_seo");
  if ("error" in gate) return gate.error;
  const body = (await req.json()) as { date?: string; values?: Record<string, string> };
  const today = kyivToday();
  const date = body.date || today;
  if (!isDayKey(date) || date > today) return NextResponse.json({ error: "Дата некоректна або в майбутньому" }, { status: 400 });
  const rows = await positionRows(true);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const items: { queryId: string; position: number | null }[] = [];
  for (const [queryId, raw] of Object.entries(body.values ?? {})) {
    if (!String(raw ?? "").trim()) continue; // empty — skipped
    const q = byId.get(queryId);
    if (!q) return NextResponse.json({ error: "Запит не знайдено" }, { status: 400 });
    const p = parsePosition(String(raw));
    if (p === undefined) return NextResponse.json({ error: `«${q.query}»: позиція має бути числом 1–1000 або «-» (поза топом)` }, { status: 400 });
    items.push({ queryId, position: p });
  }
  if (!items.length) return NextResponse.json({ error: "Не внесено жодної позиції" }, { status: 400 });
  await savePositions(date, items);
  return NextResponse.json({ ok: true, saved: items.length });
}
