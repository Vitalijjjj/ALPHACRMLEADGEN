import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { alertTelegramConfigured, computeAlerts, getAlertState, saveAlertSettings } from "@/lib/adAlertsServer";

export const maxDuration = 60;

// «Що горить»: the same items the daily Telegram message is built from. GET — items + thresholds + Telegram status; PUT — thresholds.
export async function GET() {
  const gate = await requireAccess("ads");
  if ("error" in gate) return gate.error;
  try {
    const [{ items, settings }, state] = await Promise.all([computeAlerts(), getAlertState()]);
    return NextResponse.json({
      at: new Date().toISOString(), items, settings,
      telegram: { configured: alertTelegramConfigured(), sentDay: state.sentDay ?? null, status: state.status ?? null, error: state.error ?? null },
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 200) : "Не вдалося порахувати" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const gate = await requireAccess("ads");
  if ("error" in gate) return gate.error;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Потрібні пороги" }, { status: 400 });
  return NextResponse.json(await saveAlertSettings(body));
}
