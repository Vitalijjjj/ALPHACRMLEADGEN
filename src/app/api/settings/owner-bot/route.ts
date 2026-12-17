import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { db } from "@/lib/db";
import { KEYS, normalizeOwnerBot } from "@/lib/ownerBot";
import { getOwnerBot } from "@/lib/ownerBotServer";
import type { Prisma } from "@prisma/client";

// Owner-only: the owner bot's settings (Setting keys ownerTelegramChatId, ownerTimeZone, workdayStart, ownerBot).
export async function GET() {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  if (!gate.access.owner) return NextResponse.json({ error: "Лише власник" }, { status: 403 });
  const s = await getOwnerBot();
  return NextResponse.json({ ...s, env: { token: !!process.env.TELEGRAM_BOT_TOKEN, webhookSecret: !!process.env.TELEGRAM_WEBHOOK_SECRET, cron: !!process.env.CRON_SECRET } });
}

export async function PUT(req: NextRequest) {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  if (!gate.access.owner) return NextResponse.json({ error: "Лише власник" }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const s = normalizeOwnerBot({ chat: b.chatId, tz: b.tz, workday: b.workdayStart, bot: b });
  const put = (key: string, value: Prisma.InputJsonValue) => db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  await put(KEYS.chat, s.chatId);
  await put(KEYS.tz, s.tz);
  await put(KEYS.workday, s.workdayStart);
  await put(KEYS.bot, { enabled: s.enabled, quietFrom: s.quietFrom, quietTo: s.quietTo, prepaymentDays: s.prepaymentDays, push: s.push, clientText: s.clientText, stageTemplates: s.stageTemplates });
  return NextResponse.json(await getOwnerBot());
}
