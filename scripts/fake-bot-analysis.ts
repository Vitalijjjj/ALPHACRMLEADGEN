// Fake «owner's bot» for the local dev of feature/voice-kp-chats: answers transcript.ready for one conversation through the real
// Bot API endpoint (POST /api/bot/conversations/<callId>/analysis) with a test token issued in the LOCAL database.
// Usage: npx tsx --tsconfig tsconfig.json --env-file=.env.local scripts/fake-bot-analysis.ts <callId>
import { issueToken } from "@/lib/botAuthServer";
import { isLocalDbUrl } from "@/lib/devDbGuard";

const callId = process.argv[2];
const CRM = process.env.CRM_URL || "http://localhost:3002";
if (!callId) { console.error("callId?"); process.exit(1); }
if (!isLocalDbUrl(process.env.DATABASE_URL) || !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(CRM)) { console.error("Лише локально — зупиняюсь."); process.exit(1); }

const analysis = {
  summary: "Олена має квітковий магазин «Квіткова Лавка» у Львові, замовлення зараз лише через Instagram і телефон. Хоче сайт-каталог із вибором букета, доставкою на дату й оплатою карткою. Каталог близько 120 позицій. Мови — українська та англійська. Бюджет до 700 €. Запуск до 15 лютого, до Дня закоханих. Домовились надіслати КП і зідзвонитися в четвер о 10:00.",
  needs: ["каталог букетів з цінами", "доставка на дату", "оплата карткою"], niche: "квіти", siteType: "АІ каталог",
  pages: [{ name: "Головна", blocks: ["Банер", "Популярні букети", "Доставка", "Відгуки"] }, { name: "Каталог", blocks: ["Фільтри", "Картки товарів"] }, { name: "Доставка", blocks: ["Карта районів"] }],
  languages: ["uk", "en"], budget: "до 700 €", deadline: "до 15 лютого", nextStep: "Надіслати КП; дзвінок у четвер о 10:00",
};
async function main() {
  const { token } = await issueToken();
  const r = await fetch(`${CRM}/api/bot/conversations/${encodeURIComponent(callId)}/analysis`, {
  method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(analysis) });
  console.log(`Bot API: HTTP ${r.status}`, (await r.text()).slice(0, 200));
  process.exit(r.ok ? 0 : 1);
}
void main();
