// Admin notification to the Telegram chat (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID). Never throws: false when not sent.
export async function sendTelegram(text: string, buttons?: { text: string; url: string }[]): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true, ...(buttons?.length ? { reply_markup: { inline_keyboard: buttons.map((b) => [b]) } } : {}) }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
