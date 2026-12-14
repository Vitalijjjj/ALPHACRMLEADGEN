import { NextRequest, NextResponse } from "next/server";
import { forbidden, requireAccess } from "@/lib/accessServer";
import { ensureSchema } from "@/lib/db";
import { applyBudgetToAmount, budgetPreview } from "@/lib/budgetAmountServer";

export const maxDuration = 60;

// «Перенести бюджет у суму» (owner only). GET — the preview (nothing changes). POST { confirm: true } — apply.
async function gate() {
  const g = await requireAccess("settings");
  if ("error" in g) return g.error;
  if (!g.access.owner) return forbidden("Лише власник");
  return null;
}

export async function GET() {
  const denied = await gate();
  if (denied) return denied;
  try {
    await ensureSchema();
    return NextResponse.json(await budgetPreview());
  } catch (e) {
    console.error("GET /api/settings/budget-to-amount:", e);
    return NextResponse.json({ error: "DB error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const denied = await gate();
  if (denied) return denied;
  const body = (await req.json().catch(() => null)) as { confirm?: unknown } | null;
  if (body?.confirm !== true) return NextResponse.json({ error: "confirm: true required" }, { status: 400 });
  try {
    await ensureSchema();
    return NextResponse.json(await applyBudgetToAmount());
  } catch (e) {
    console.error("POST /api/settings/budget-to-amount:", e);
    return NextResponse.json({ error: "DB error" }, { status: 500 });
  }
}
