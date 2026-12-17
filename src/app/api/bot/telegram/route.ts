import { NextRequest, NextResponse } from "next/server";
import { checkWebhookSecret, handleUpdate, type Update } from "@/lib/ownerBotServer";

export const maxDuration = 30;

// Telegram webhook of the owner bot. Telegram sends `X-Telegram-Bot-Api-Secret-Token` = OWNER_BOT_WEBHOOK_SECRET
// (set once with setWebhook … secret_token=…). Only the owner's chat is answered; any other chat is ignored.
export async function POST(req: NextRequest) {
  if (!checkWebhookSecret(req.headers.get("x-telegram-bot-api-secret-token"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const u = (await req.json().catch(() => null)) as Update | null;
  if (!u || typeof u !== "object") return NextResponse.json({ ok: true, handled: "empty" });
  try {
    const r = await handleUpdate(u);
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    console.error("owner bot:", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: true, handled: "error" }); // 200: Telegram must not retry a broken update forever
  }
}
