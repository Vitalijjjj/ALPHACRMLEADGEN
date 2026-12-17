// Bot API auth: the token (issued by the owner in Settings → Бот; shown once, only the SHA-256 hash is stored), the people the bot
// may act for (Telegram id ↔ CRM user), the test mode. All in Setting rows (no new columns on existing tables):
//   bot.token    { hash, hint, createdAt } | { revoked, revokedAt }
//   bot.people   [{ name, telegramId, userId }]  — userId "owner" = the owner; a CRM user id; null = no CRM account (no rights)
//   bot.testMode boolean — missing = ON (events for others go to the owner as copies; others may not act)
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db, ensureSchema } from "@/lib/db";
import { OWNER_ID } from "@/lib/auth";
import { getCrmSettings } from "@/lib/crmSettingsServer";
import { NOTIFY, PAGES, withImplied, type Access } from "@/lib/access";
import type { CrmSettings } from "@/lib/crmSettings";
import { BotError, forbidden, TEST_MODE_ERROR, ACTING_RE, type Person, type Recipient } from "@/lib/botCore";

export const KEY_TOKEN = "bot.token", KEY_PEOPLE = "bot.people", KEY_TEST = "bot.testMode";
export const OWNER_TELEGRAM_ID = 717526393;
export const OWNER_NAME = "Артур";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const getSetting = async (key: string) => (await db.setting.findUnique({ where: { key } }))?.value ?? null;
const putSetting = (key: string, value: Prisma.InputJsonValue) => db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });

// ── token ──
export async function issueToken(now = new Date()): Promise<{ token: string; hint: string }> {
  const token = `crm_${randomBytes(32).toString("base64url")}`;
  const hint = token.slice(-4);
  await putSetting(KEY_TOKEN, { hash: sha(token), hint, createdAt: now.toISOString() });
  return { token, hint };
}
export async function revokeToken(now = new Date()) { await putSetting(KEY_TOKEN, { revoked: true, revokedAt: now.toISOString() }); }
export async function tokenInfo(): Promise<{ active: boolean; hint: string | null; createdAt: string | null }> {
  const v = (await getSetting(KEY_TOKEN)) as Record<string, unknown> | null;
  return v && typeof v.hash === "string" ? { active: true, hint: String(v.hint ?? ""), createdAt: String(v.createdAt ?? "") } : { active: false, hint: null, createdAt: null };
}
export async function verifyToken(header: string | null): Promise<boolean> {
  const token = (header ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return false;
  const v = (await getSetting(KEY_TOKEN)) as Record<string, unknown> | null;
  if (!v || typeof v.hash !== "string") return false;
  const a = Buffer.from(v.hash), b = Buffer.from(sha(token));
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── people ──
export function normalizePeople(raw: unknown): Person[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: Person[] = [];
  for (const x of list) {
    const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const tg = Number(o.telegramId);
    const name = typeof o.name === "string" ? o.name.trim() : "";
    if (!name || !Number.isSafeInteger(tg) || tg <= 0 || out.some((p) => p.telegramId === tg)) continue;
    const userId = typeof o.userId === "string" && o.userId ? o.userId : null;
    out.push({ name, telegramId: tg, userId, role: userId === OWNER_ID ? "Власник" : userId ? "Співробітник" : "Без доступу до CRM" });
  }
  if (!out.some((p) => p.userId === OWNER_ID)) out.unshift({ name: OWNER_NAME, telegramId: OWNER_TELEGRAM_ID, userId: OWNER_ID, role: "Власник" });
  return out;
}
export async function getPeople(): Promise<Person[]> { return normalizePeople(await getSetting(KEY_PEOPLE)); }
export async function savePeople(list: unknown): Promise<Person[]> {
  const p = normalizePeople(list);
  await putSetting(KEY_PEOPLE, p.map(({ name, telegramId, userId }) => ({ name, telegramId, userId })));
  return p;
}
export const ownerOf = (people: Person[]): Recipient => { const o = people.find((p) => p.userId === OWNER_ID)!; return { telegramId: o.telegramId, name: o.name }; };
/** who gets an event for a task assignee (by name); not linked / none → the owner */
export function recipientFor(people: Person[], assignee: string | null | undefined): Recipient {
  const a = (assignee ?? "").trim().toLowerCase();
  const p = a ? people.find((x) => x.name.toLowerCase() === a) : undefined;
  return p ? { telegramId: p.telegramId, name: p.name } : ownerOf(people);
}

// ── test mode ──
export async function testMode(): Promise<boolean> { const v = await getSetting(KEY_TEST); return v !== false; }
export async function setTestMode(on: boolean) { await putSetting(KEY_TEST, on); }

// ── the actor (X-Acting-Telegram-Id) → CRM rights ──
export type Actor = { person: Person; access: Access; settings: CrmSettings };
async function accessOf(p: Person, settings: CrmSettings): Promise<Access | null> {
  if (p.userId === OWNER_ID) return { owner: true, userId: OWNER_ID, name: p.name, email: "", roleId: null, roleName: "Власник", pages: withImplied(PAGES.map((x) => x.key)), funnels: {}, notify: NOTIFY.map((n) => n.key) };
  if (!p.userId) return null;
  await ensureSchema();
  const u = await db.user.findUnique({ where: { id: p.userId } });
  if (!u || !u.active) return null;
  const role = settings.access.roles.find((r) => r.id === u.roleId);
  return { owner: false, userId: u.id, name: u.name, email: u.email, roleId: role?.id ?? null, roleName: role?.name ?? "Без ролі", pages: withImplied(role?.pages ?? []), funnels: role?.funnels ?? {}, notify: role?.notify ?? ["tasks"] };
}

/** null = no header and the endpoint allows it (system access); throws 400 / 403 */
export async function resolveActor(header: string | null, required: boolean, opts: { exemptTestMode?: boolean } = {}): Promise<Actor | null> {
  const h = (header ?? "").trim();
  if (!h) { if (required) throw new BotError(400, "bad_request", "Потрібен заголовок X-Acting-Telegram-Id"); return null; }
  if (!ACTING_RE.test(h)) throw new BotError(400, "bad_request", "Невірний X-Acting-Telegram-Id");
  const people = await getPeople();
  const person = people.find((p) => p.telegramId === Number(h));
  if (!person) throw forbidden("Людину з цим Telegram id не привʼязано в CRM (Налаштування → Бот)");
  if (!opts.exemptTestMode && person.userId !== OWNER_ID && (await testMode())) throw new BotError(403, "test_mode", TEST_MODE_ERROR);
  const settings = await getCrmSettings();
  const access = await accessOf(person, settings);
  if (!access) throw forbidden("У цієї людини немає облікового запису CRM або його вимкнено");
  return { person, access, settings };
}
/** the owner's rights for calls without the header (outbox, openapi, users) */
export async function systemActor(): Promise<Actor> {
  const people = await getPeople();
  const settings = await getCrmSettings();
  const person = people.find((p) => p.userId === OWNER_ID)!;
  return { person, access: (await accessOf(person, settings))!, settings };
}
