// Bot API core (pure, no DB): the outbox rules (lease, retries, stale reminders, digest, test mode), errors, phones, times, OpenAPI.
// Wire-compatible with marketing-crm-spec («CRM рахує, бот доставляє»): the bot claims events every minute, renders them, acks them.
import { zoned } from "@/lib/ownerTime";

// ── errors: always JSON { ok:false, error, code } ──
export type BotCode = "bad_request" | "unauthorized" | "forbidden" | "scope_denied" | "test_mode" | "not_found" | "conflict" | "rate_limited";
export class BotError extends Error {
  constructor(public status: number, public code: BotCode, message: string, public extra: Record<string, unknown> = {}) { super(message); }
}
export const bad = (m: string) => new BotError(400, "bad_request", m);
export const notFound = (m = "Не знайдено") => new BotError(404, "not_found", m);
export const conflict = (m: string, extra: Record<string, unknown> = {}) => new BotError(409, "conflict", m, extra);
export const forbidden = (m = "Немає доступу") => new BotError(403, "forbidden", m);
export const TEST_MODE_ERROR = "test mode";

// ── the outbox rules ──
export const LEASE_MS = 2 * 60_000;
export const RETRY_MINUTES = [1, 5, 30] as const;
export const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;
export const STALE_MS = 6 * 3600_000;
export const BATCH_THRESHOLD = 5;
export const CLAIM_MAX = 200;
/** reminders lose their sense with time: older than 6 h → closed as stale, never served */
export const STALE_TYPES = new Set(["meeting.reminder", "meeting.confirm_client", "task.due", "morning.plan", "calls.next"]);
/** never folded into a digest: meeting reminders and the call card need their own buttons now; the plan is a summary itself;
 *  «Закинь клієнту» carries the phone and the ready text; transcript.ready is work for the bot (call id + answer url), a digest would lose it */
export const NEVER_GROUPED = new Set(["digest.batch", "meeting.reminder", "meeting.confirm_client", "morning.plan", "calls.next", "transcript.ready"]);
export const SILENT_PREFIXES = ["expired", "grouped into", "suppressed", "throttled"];

export type Recipient = { telegramId: number; name: string };
export type EventPayload = Record<string, unknown> & { recipients: Recipient[]; chatId: null; buttons: string[]; testFor?: { name: string; role: string } };
export type OutRow = { id: string; type: string; payload: EventPayload; dueAt: Date; attempts: number };
export const publicId = (id: string) => `evt_${id}`;
export const rawId = (id: string) => id.replace(/^evt_/, "");

/** after a failed delivery: the next try (1, 5, 30 min) or null = failed for good */
export function retryAt(attemptsAfter: number, now: Date): Date | null {
  return attemptsAfter < MAX_ATTEMPTS ? new Date(now.getTime() + RETRY_MINUTES[attemptsAfter - 1] * 60_000) : null;
}

export type Person = { name: string; telegramId: number; userId: string | null; role: string };
export type ClaimPlan = { serve: OutRow[]; close: { id: string; reason: string }[]; create: OutRow[] };

/**
 * What a claim serves (pure): stale reminders closed; test mode (copies to the owner, «open» only, testFor);
 * more than 5 groupable events to one person → one digest.batch. New rows (copies, digests) get ids from `newId`.
 */
export function planClaim(rows: OutRow[], now: Date, o: { testMode: boolean; owner: Recipient; people: Person[]; newId: () => string; url: (path: string) => string }): ClaimPlan {
  const close: ClaimPlan["close"] = [];
  const create: OutRow[] = [];
  let live: OutRow[] = [];
  for (const r of rows) {
    if (STALE_TYPES.has(r.type) && now.getTime() - r.dueAt.getTime() > STALE_MS) close.push({ id: r.id, reason: "expired: stale reminder" });
    else live.push(r);
  }
  if (o.testMode) {
    const next: OutRow[] = [];
    for (const r of live) {
      const rec = r.payload.recipients ?? [];
      const others = rec.filter((x) => x.telegramId !== o.owner.telegramId);
      if (!others.length) { next.push(r); continue; }
      for (const x of others) {
        const p = o.people.find((pp) => pp.telegramId === x.telegramId);
        const copy: OutRow = { id: o.newId(), type: r.type, dueAt: r.dueAt, attempts: 0, payload: { ...r.payload, recipients: [o.owner], buttons: r.payload.buttons.filter((b) => b === "open"), testFor: { name: x.name, role: p?.role ?? "Співробітник" } } };
        create.push(copy); next.push(copy);
      }
      if (others.length < rec.length) next.push({ ...r, payload: { ...r.payload, recipients: [o.owner] } });
      else close.push({ id: r.id, reason: "suppressed: test mode (copied to the owner)" });
    }
    live = next;
  }
  // digest.batch: > 5 groupable events to one person in this claim
  const byPerson = new Map<number, OutRow[]>();
  for (const r of live) {
    const rec = r.payload.recipients ?? [];
    if (rec.length !== 1 || NEVER_GROUPED.has(r.type)) continue;
    const k = rec[0].telegramId;
    byPerson.set(k, [...(byPerson.get(k) ?? []), r]);
  }
  for (const [, group] of byPerson) {
    if (group.length <= BATCH_THRESHOLD) continue;
    const batch = makeBatch(group, o.newId(), now, o.url);
    for (const g of group) {
      live = live.filter((x) => x !== g);
      if (create.includes(g)) create.splice(create.indexOf(g), 1);
      else close.push({ id: g.id, reason: `grouped into ${publicId(batch.id)}` });
    }
    create.push(batch); live.push(batch);
  }
  return { serve: live, close, create };
}

const CAT = (type: string) => (type.startsWith("lead.") ? "leads" : type.startsWith("task.") ? "tasks" : type.startsWith("meeting.") ? "meetings" : "other");
export function makeBatch(group: OutRow[], id: string, now: Date, url: (path: string) => string): OutRow {
  const counts: Record<string, number> = { leads: 0, tasks: 0, meetings: 0, other: 0 };
  for (const g of group) counts[CAT(g.type)]++;
  const links = [
    counts.leads ? { kind: "leads", label: "Ліди", url: url("/leads") } : null,
    counts.tasks ? { kind: "tasks", label: "Задачі", url: url("/tasks") } : null,
  ].filter(Boolean);
  const items = group.slice(0, 10).map((g) => {
    const e = (g.payload.lead ?? g.payload.task ?? g.payload.meeting ?? {}) as { code?: string; title?: string; name?: string; url?: string };
    return { type: g.type, code: e.code ?? null, title: e.title ?? e.name ?? null, url: e.url ?? null };
  });
  const first = group[0].payload;
  return {
    id, type: "digest.batch", dueAt: now, attempts: 0,
    payload: { count: group.length, counts, links, items, recipients: first.recipients, chatId: null, buttons: ["open"], ...(first.testFor ? { testFor: first.testFor } : {}) },
  };
}

// ── people, phones, times ──
/** +380 67 ••• •• 12 (Ukrainian), +XXX ••• NN (others) */
export function maskPhone(phone: string | null | undefined): string | null {
  const d = String(phone ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (d.length === 12 && d.startsWith("380")) return `+380 ${d.slice(3, 5)} ••• •• ${d.slice(-2)}`;
  if (d.length < 7) return `+${d.slice(0, 3)} ••• (неповний)`;
  return `+${d.slice(0, 3)} ••• ${d.slice(-2)}`;
}
/** «2026-12-18 15:00» in the owner's zone */
export const local = (at: Date | null | undefined, tz: string) => (at ? `${zoned(at, tz).day} ${zoned(at, tz).time}` : null);
/** { at: ISO (UTC, with Z), atLocal } */
export const timePair = (name: string, at: Date | null | undefined, tz: string) => ({ [name]: at ? at.toISOString() : null, [`${name}Local`]: local(at, tz) });

export const ACTING_RE = /^\d{1,15}$/;

// ── OpenAPI from the endpoint registry ──
export type Json = Record<string, unknown>;
export type EndpointDoc = {
  method: "GET" | "POST" | "PATCH" | "PUT"; path: string; summary: string; description?: string;
  acting: "required" | "optional" | "none"; query?: Record<string, Json>; body?: Json; errors?: Partial<Record<400 | 403 | 404 | 409, string>>;
};
export function openapi(endpoints: EndpointDoc[], server: string): Json {
  const paths: Record<string, Json> = {};
  for (const e of endpoints) {
    const p = e.path.replace(/\[(\w+)\]/g, "{$1}");
    const params: Json[] = [...p.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
    for (const [name, schema] of Object.entries(e.query ?? {})) params.push({ name, in: "query", required: false, schema });
    if (e.acting !== "none") params.push({ name: "X-Acting-Telegram-Id", in: "header", required: e.acting === "required", schema: { type: "string", pattern: "^\\d{1,15}$" }, description: "Telegram id людини, від імені якої дія (права CRM)" });
    const responses: Json = { 200: { description: "OK · { ok:true, … }" }, 401: { description: "Невірний токен · { ok:false, error, code:\"unauthorized\" }" } };
    if (e.acting === "required") responses[400] = { description: "Немає або невірний X-Acting-Telegram-Id" };
    responses[403] = { description: "Немає прав (code: forbidden / scope_denied) або тестовий режим (code: test_mode, error: \"test mode\")" };
    for (const [code, d] of Object.entries(e.errors ?? {})) responses[code] = { description: d };
    paths[p] = { ...(paths[p] ?? {}), [e.method.toLowerCase()]: {
      operationId: `${e.method}_${p.replace(/[^a-zA-Z]+/g, "_")}`, summary: e.summary, ...(e.description ? { description: e.description } : {}),
      parameters: params, ...(e.body ? { requestBody: { required: true, content: { "application/json": { schema: e.body } } } } : {}), responses,
    } };
  }
  return {
    openapi: "3.1.0",
    info: { title: "CRM AlphaDigital · API для бота", version: "1.0.0", description: "CRM рахує, бот доставляє: події в outbox (claim/ack), дії кнопок, розмова з AI. Помилки: { ok:false, error, code }." },
    servers: [{ url: server }], security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    paths,
  };
}
