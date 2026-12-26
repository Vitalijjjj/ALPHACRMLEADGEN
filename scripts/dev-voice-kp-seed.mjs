// Test data for the local dev of feature/voice-kp-chats: one lead «Олена · Квіткова Лавка» (phone, Telegram, amount, type, deadline)
// so «Розмови», «Чат» and the КП can be tried. Idempotent; refuses to touch a non-local database.
import { PrismaClient } from "@prisma/client";

const url = process.env.DATABASE_URL || "";
let host = "";
try { host = new URL(url).hostname; } catch { /* empty */ }
if (!["localhost", "127.0.0.1", "::1"].includes(host)) { console.error("Сід лише для локальної бази — зупиняюсь."); process.exit(1); }

const db = new PrismaClient();
const MARK = "dev-voice-kp";
try {
  const found = await db.lead.findFirst({ where: { customFields: { path: ["seed"], equals: MARK } }, select: { id: true } });
  const lead = found ?? await db.lead.create({ data: {
    name: "Олена", projectName: "Квіткова Лавка", phone: "380991112233", telegram: "olena_flowers_test", status: "QUALIFIED",
    amount: 650, currency: "EUR", service: "АІ каталог", projectDeadline: "до 15 лютого", niche: "квіти",
    tags: [], usedServices: [], customFields: { seed: MARK },
  }, select: { id: true } });
  console.log(`Тестовий лід: http://localhost:3002/leads?open=${lead.id}`);
} finally { await db.$disconnect(); }
