import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { payMonth, saveAccountant, taxMonths } from "@/lib/fopTaxesServer";
import type { TaxLineKey } from "@/lib/fopTaxes";

export const maxDuration = 30;

// ФОП taxes by calendar month. GET — every ФОП × month; PUT — the accountant's sums; POST — «Сплачено».
export async function GET() {
  const gate = await requireAccess("fin_taxes");
  if ("error" in gate) return gate.error;
  return NextResponse.json(await taxMonths());
}

const MONTH = /^\d{4}-\d{2}$/;

export async function PUT(req: NextRequest) {
  const gate = await requireAccess("fin_taxes");
  if ("error" in gate) return gate.error;
  const b = await req.json().catch(() => null);
  if (!b || typeof b.group !== "string" || !MONTH.test(b.month ?? "")) return NextResponse.json({ error: "Потрібні group і month" }, { status: 400 });
  const values: Partial<Record<TaxLineKey, number | null>> = {};
  for (const k of ["tax6", "esv", "single", "military"] as TaxLineKey[]) {
    if (!(k in (b.values ?? {}))) continue;
    const v = b.values[k];
    values[k] = v === null || v === "" ? null : Number(String(v).replace(/\s/g, "").replace(",", "."));
  }
  await saveAccountant(b.group, b.month, values, typeof b.note === "string" ? b.note : undefined);
  return NextResponse.json({ ok: true });
}

export async function POST(req: NextRequest) {
  const gate = await requireAccess("fin_taxes");
  if ("error" in gate) return gate.error;
  const b = await req.json().catch(() => null);
  if (!b || typeof b.group !== "string" || !MONTH.test(b.month ?? "") || typeof b.accountId !== "string") {
    return NextResponse.json({ error: "Потрібні group, month і accountId" }, { status: 400 });
  }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date ?? "") ? new Date(`${b.date}T12:00:00`) : new Date();
  try {
    const made = await payMonth(b.group, b.month, date, b.accountId);
    return NextResponse.json({ ok: true, made });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
