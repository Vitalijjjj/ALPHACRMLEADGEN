// ════════════════════════════════════════════════════════════════
//  Єдине місце стику месенджерів (messenger-kit) з нашою CRM: вхід, права, події.
//  Мапінг каркаса: User → наші користувачі (власник "owner" + model User); Deal → Lead (dealId = Lead.id);
//  Contact / DealContact → власні контакти ліда (phone, telegram; WhatsApp = phone). Окремих таблиць немає.
// ════════════════════════════════════════════════════════════════
import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { OWNER_ID } from "@/lib/auth";
import { requireAccess as requireCrmAccess, visibleLeadsWhere } from "@/lib/accessServer";
import type { Access as CrmAccess } from "@/lib/access";
import type { CrmSettings } from "@/lib/crmSettings";
import { ensureChatSchema } from "./schema";

export { OWNER_ID };

export interface Access {
  userId: string
  name: string
  /** Власник: підключає акаунти, бачить усіх лідів */
  isAdmin: boolean
  /** Може видаляти / скасовувати чужі повідомлення (поки лише власник) */
  isFull: boolean
  /** Технічний користувач — у нас таких немає */
  isBot: boolean
  /** Права CRM, з яких рахується видимість лідів (одне правило для canSeeDeal і dealScope) */
  crm: CrmAccess
  settings: CrmSettings
}

// ── Лише для тестів: NextAuth auth() у node:test не працює, тому тест підставляє «хто увійшов». Поза NODE_ENV=test ігнорується.
type Resolver = () => Promise<{ crm: CrmAccess; settings: CrmSettings } | null>
let testResolver: Resolver | null = null
export function setChatAccessForTests(fn: Resolver | null) {
  if (process.env.NODE_ENV !== "test") throw new Error("setChatAccessForTests is test-only")
  testResolver = fn
}

function toChat(crm: CrmAccess, settings: CrmSettings): Access {
  return { userId: crm.userId, name: crm.name, isAdmin: crm.owner, isFull: crm.owner, isBot: false, crm, settings }
}

export async function getAccess(): Promise<Access | null> {
  if (testResolver && process.env.NODE_ENV === "test") {
    const r = await testResolver()
    return r ? toChat(r.crm, r.settings) : null
  }
  const r = await requireCrmAccess()
  if ("error" in r) return null
  return toChat(r.access, r.settings)
}

/** { admin: true } — лише власник (акаунти месенджерів, ключі Telegram). Без входу — 401. */
export async function requireAccess(opts: { admin?: boolean } = {}): Promise<{ access: Access; error: null } | { access: null; error: NextResponse }> {
  const access = await getAccess()
  if (!access) return { access: null, error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  if (opts.admin && !access.isAdmin) return { access: null, error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) }
  await ensureChatSchema()
  return { access, error: null }
}

/** Умова Prisma «ліди, які бачить користувач» — те саме правило, що й у списку лідів CRM (visibleLeadsWhere). */
export function dealScope(access: Access): Prisma.LeadWhereInput {
  if (access.isAdmin) return {}
  return visibleLeadsWhere(access.crm, access.settings) ?? {}
}

/** Чи бачить користувач лід. Перевіряється ТІЄЮ САМОЮ умовою dealScope у базі — правило одне. */
export async function canSeeDeal(access: Access, leadId: string): Promise<boolean> {
  if (access.isAdmin) return (await db.lead.count({ where: { id: leadId } })) > 0
  return (await db.lead.count({ where: { AND: [{ id: leadId }, dealScope(access)] } })) > 0
}

// ───────── Події ─────────

/** Незнайомі люди лідів не створюють (рішення власника): чужі розмови в CRM не зберігаються. */
export async function createLeadFromChat(): Promise<null> { return null }

/** Рух у переписці. Дату оновлення ліда не чіпаємо, щоб не ламати сортування «нещодавні». */
export async function touchDeal(dealId: string) { void dealId }

/** Менеджер відповів клієнту (з CRM чи з телефона) — фактичний контакт: «Останній контакт» ліда. */
export async function onManagerReply(dealId: string, authorId: string | null) {
  void authorId
  await db.$executeRaw`UPDATE "Lead" SET "lastContact" = NOW() WHERE "id" = ${dealId}`.catch(() => {})
}

/** Запис у стрічку ліда (нотатка). */
export async function addDealHistory(dealId: string, text: string, authorId: string | null) {
  void authorId
  await db.activity.create({ data: { type: "NOTE", content: text.slice(0, 1000), leadId: dealId } }).catch(() => {})
}

/** Журнал дій власника з акаунтами месенджерів (останні 100) — у ChatSetting "chat.audit". */
export async function logAudit(userId: string, text: string) {
  const key = "chat.audit"
  const row = await db.chatSetting.findUnique({ where: { key } }).catch(() => null)
  let list: { at: string; userId: string; text: string }[] = []
  try { const v = JSON.parse(row?.value ?? "[]"); if (Array.isArray(v)) list = v } catch {}
  list = [...list, { at: new Date().toISOString(), userId, text: text.slice(0, 300) }].slice(-100)
  const value = JSON.stringify(list)
  await db.chatSetting.upsert({ where: { key }, create: { key, value }, update: { value } }).catch(() => {})
}

/** Користувачі для галочок «хто бачить акаунт»: власник + активні користувачі CRM */
export async function listChatUsers(): Promise<{ id: string; name: string }[]> {
  const users = await db.user.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }).catch(() => [])
  return [{ id: OWNER_ID, name: "Власник" }, ...users]
}
export const userNames = async (ids: string[]) => {
  const rest = ids.filter((i) => i !== OWNER_ID)
  const users = rest.length ? await db.user.findMany({ where: { id: { in: rest } }, select: { id: true, name: true } }) : []
  return [...(ids.includes(OWNER_ID) ? [{ id: OWNER_ID, name: "Власник" }] : []), ...users]
}
