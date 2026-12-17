import { NextRequest, NextResponse } from "next/server";
import { leadDisplayName } from "@/lib/leadOptions";
import { formatMoney } from "@/lib/currency";
import { db } from "@/lib/db";
import { runTaxNotice } from "@/lib/fopTaxesServer";


async function sendTelegram(text: string) {
  const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
  const CHAT_ID = process.env.TELEGRAM_CHAT_ID;
  if (!BOT_TOKEN || !CHAT_ID) {
    console.warn("[reminders] TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not set");
    return false;
  }
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: CHAT_ID, text, parse_mode: "HTML" }),
  });
  if (!res.ok) {
    console.error("[reminders] Telegram error:", await res.text());
    return false;
  }
  return true;
}

/** cron only (Vercel cron and the GitHub Actions workflow send `Authorization: Bearer $CRON_SECRET`); no secret set → closed */
function remindersAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  return !!secret && req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(req: NextRequest) {
  if (!remindersAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const now = new Date();
  let sent = 0;

  // ── ФОП taxes of the previous month (from the 9th, once a month) ──
  try {
    if (await runTaxNotice()) sent++;
  } catch (e) {
    console.error("[reminders] tax notice:", e);
  }

  // ── Task reminders (generic) ──
  const tasks = await db.task.findMany({
    where: { remindAt: { lte: now }, remindSent: false },
    include: { lead: { select: { name: true, number: true, phone: true } } },
  });

  for (const task of tasks) {
    const who = task.lead ? ` (${leadDisplayName(task.lead)})` : "";
    const ok = await sendTelegram(
      `🔔 <b>Нагадування про задачу</b>\n\n` +
      `📋 ${task.title}${who}\n` +
      `⚡ Пріоритет: ${task.priority}\n` +
      (task.deadline ? `📅 Дедлайн: ${task.deadline.toLocaleDateString("uk-UA")}\n` : "") +
      `\n👉 Відкрий CRM для деталей`
    );
    if (ok) {
      await db.task.update({ where: { id: task.id }, data: { remindSent: true } });
      sent++;
    }
  }

  // ── Lead generic reminders (remindAt) ──
  const leadsGeneric = await db.lead.findMany({
    where: { remindAt: { lte: now }, remindSent: false },
  });

  for (const lead of leadsGeneric) {
    const ok = await sendTelegram(
      `🔔 <b>Нагадування про ліда</b>\n\n` +
      `👤 ${leadDisplayName(lead)}\n` +
      (lead.status ? `📊 Статус: ${lead.status}\n` : "") +
      (lead.instagram ? `📸 @${lead.instagram}\n` : "") +
      (lead.telegram ? `✈️ @${lead.telegram}\n` : "") +
      `\n👉 Відкрий CRM для деталей`
    );
    if (ok) {
      await db.lead.update({ where: { id: lead.id }, data: { remindSent: true } });
      sent++;
    }
  }

  // ── Lead push reminders (pushAt) — детальний формат ──
  const leadsPush = await db.lead.findMany({
    where: { pushAt: { lte: now }, pushSent: false },
  });

  for (const lead of leadsPush) {
    const pushDate = lead.pushAt
      ? lead.pushAt.toLocaleString("uk-UA", { timeZone: "Europe/Warsaw", dateStyle: "short", timeStyle: "short" })
      : "—";

    const lines = [
      `🔔 <b>Нагадування по ліду</b>`,
      ``,
      `<b>Угода:</b> ${leadDisplayName(lead)}`,
      lead.instagram   ? `<b>Instagram:</b> @${lead.instagram}` : null,
      lead.telegram    ? `<b>Telegram:</b> @${lead.telegram}` : null,
      lead.phone       ? `<b>Телефон:</b> ${lead.phone}` : null,
      lead.service     ? `<b>Послуга:</b> ${lead.service}` : null,
      lead.amount      ? `<b>Сума:</b> ${formatMoney(lead.amount, lead.currency)}` : null,
      `<b>Коли запушити:</b> ${pushDate}`,
      lead.projectDeadline ? `<b>Термін:</b> ${lead.projectDeadline}` : null,
      lead.siteStructure   ? `\n<b>Структура сайту:</b>\n${lead.siteStructure}` : null,
      lead.pushComment     ? `\n<b>💬 Коментар до пушу:</b>\n${lead.pushComment}` : null,
    ];

    const message = lines.filter((l) => l !== null).join("\n");

    const ok = await sendTelegram(message);
    if (ok) {
      await db.lead.update({ where: { id: lead.id }, data: { pushSent: true } });
      sent++;
    } else {
      console.error(`[reminders] Failed to send push reminder for lead ${lead.id}`);
    }
  }

  return NextResponse.json({ ok: true, sent });
}
