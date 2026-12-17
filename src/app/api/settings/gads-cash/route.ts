import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema } from "@/lib/db";
import { forbidden, requireAccess } from "@/lib/accessServer";
import { getFinance } from "@/lib/financeServer";
import { getGadsCash, syncGoogleCashflow } from "@/lib/gadsCashServer";
import { GADS_CASH_KEY, normalizeGadsCash } from "@/lib/gadsCash";

// «Витрати Google Ads у кешфлоу» (Setting «gadsCash» = { enabled, accountId, from }). Read + preview: settings access; change: the owner.
// GET returns the settings, the accounts to choose from and a DRY RUN of what the next sync would write (nothing is written).
export async function GET() {
  const gate = await requireAccess("settings");
  if ("error" in gate) return gate.error;
  try {
    const [s, fin] = await Promise.all([getGadsCash(), getFinance()]);
    const preview = await syncGoogleCashflow({ dryRun: true, settings: { ...s, enabled: true } }).catch((e) => ({ error: String(e instanceof Error ? e.message : e).slice(0, 200) }));
    return NextResponse.json({ ...s, accounts: fin.accounts.map((a) => ({ id: a.id, name: a.name, currency: a.currency })), preview });
  } catch (e) {
    console.error("GET /api/settings/gads-cash:", e);
    return NextResponse.json({ error: "DB error" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const gate = await requireAccess("settings");
  if ("error" in gate) return gate.error;
  if (!gate.access.owner) return forbidden("Змінює лише власник");
  const value = normalizeGadsCash(await req.json().catch(() => null));
  try {
    await ensureSchema();
    await db.setting.upsert({ where: { key: GADS_CASH_KEY }, create: { key: GADS_CASH_KEY, value }, update: { value } });
    // turned on → write right away from what is already imported (idempotent)
    const sync = value.enabled ? await syncGoogleCashflow({ settings: value }) : null;
    return NextResponse.json({ ...value, sync });
  } catch (e) {
    console.error("PUT /api/settings/gads-cash:", e);
    return NextResponse.json({ error: "DB error" }, { status: 500 });
  }
}
