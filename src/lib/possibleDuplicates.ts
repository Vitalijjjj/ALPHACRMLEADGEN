// «Можливі дублі» — чисті правила (без бази). Сервер: src/lib/possibleDuplicatesServer.ts.
// Група — ліди з однаковим нормалізованим телефоном (+380…, кілька номерів у полі рахуються окремо) або Telegram-ніком.
// Автозлиття немає: людина сама обирає «Об'єднати» (з основним лідом) або «Це різні люди».
import { toE164 } from "@/lib/phone";
import { normPhone, normTelegram } from "@/lib/messenger/contacts";

export type DupLead = { id: string; phone: string | null; telegram: string | null };

/** ключі людини: «p:+380…» для кожного номера, «t:нік» для Telegram */
export function dupKeys(l: Pick<DupLead, "phone" | "telegram">): string[] {
  const keys = new Set<string>();
  for (const part of String(l.phone ?? "").split(/[,;/\n]/)) {
    const e = toE164(part) ?? (normPhone(part) || null);
    // короткі «номери» (менше 9 цифр) — не номер, а сміття в полі; за ними не групуємо
    if (e && e.replace(/\D/g, "").length >= 9) keys.add(`p:${e.startsWith("+") ? e : `+${e}`}`);
  }
  const tg = normTelegram(l.telegram);
  if (tg && tg.length >= 3) keys.add(`t:${tg.toLowerCase()}`);
  return [...keys];
}

export type DupGroup = { key: string; ids: string[]; by: ("phone" | "telegram")[] };

/** групи з ≥ 2 лідів (зв'язність: A і B мають спільний номер, B і C — спільний нік → одна група) */
export function findGroups(leads: DupLead[]): DupGroup[] {
  const parent = new Map<string, string>();
  const find = (x: string): string => { let r = x; while (parent.get(r) !== r) r = parent.get(r)!; let c = x; while (c !== r) { const n = parent.get(c)!; parent.set(c, r); c = n; } return r; };
  const owner = new Map<string, string>();
  const shared = new Map<string, Set<"phone" | "telegram">>();
  for (const l of leads) parent.set(l.id, l.id);
  const via: { a: string; b: string; kind: "phone" | "telegram" }[] = [];
  for (const l of leads) for (const k of dupKeys(l)) {
    const o = owner.get(k);
    if (!o) { owner.set(k, l.id); continue; }
    via.push({ a: o, b: l.id, kind: k.startsWith("p:") ? "phone" : "telegram" });
    const ra = find(o), rb = find(l.id);
    if (ra !== rb) parent.set(rb, ra);
  }
  const members = new Map<string, string[]>();
  for (const l of leads) { const r = find(l.id); members.set(r, [...(members.get(r) ?? []), l.id]); }
  for (const v of via) { const r = find(v.a); shared.set(r, (shared.get(r) ?? new Set()).add(v.kind)); }
  const out: DupGroup[] = [];
  for (const [r, ids] of members) if (ids.length > 1) {
    const sorted = [...ids].sort();
    out.push({ key: groupKey(sorted), ids: sorted, by: [...(shared.get(r) ?? [])].sort() });
  }
  return out;
}

export const groupKey = (ids: string[]) => [...ids].sort().join(",");

/** «Це різні люди» ховає групу, поки до неї не додасться новий лід (група ⊆ уже відхиленої) */
export function isDismissed(ids: string[], dismissed: string[][]): boolean {
  return dismissed.some((d) => { const s = new Set(d); return ids.every((id) => s.has(id)); });
}

export type MergeLead = {
  id: string; number: number; name: string; phone: string | null; email: string | null; telegram: string | null; instagram: string | null;
  comment: string | null; tags: string[]; usedServices: string[]; links: string[]; customFields: unknown; createdAt: Date | string;
  [field: string]: unknown;
};

/** поля, які основний лід бере в другого, лише якщо в нього самого порожньо */
export const FILL_FIELDS = ["projectName", "payer", "email", "telegram", "instagram", "source", "sourceDetail", "geo", "niche", "amount", "siteStructure", "languages", "service", "paymentSystem", "projectDeadline", "messenger", "heardFrom", "budget", "siteWhen", "caseUrl", "partnerId"] as const;
const empty = (v: unknown) => v === null || v === undefined || (typeof v === "string" && !v.trim());

/**
 * Що записати в основного ліда: порожні поля — з інших (за порядком), телефони — усі різні номери через кому,
 * теги / послуги / зв'язки — об'єднання, нотатки — разом, поля воронки — яких бракує. Основний нічого свого не втрачає.
 */
export function mergedFields(main: MergeLead, others: MergeLead[]): { data: Record<string, unknown>; changes: { label: string; from: string; to: string }[] } {
  const data: Record<string, unknown> = {};
  const changes: { label: string; from: string; to: string }[] = [];
  for (const f of FILL_FIELDS) {
    if (!empty(main[f])) continue;
    const src = others.find((o) => !empty(o[f]));
    if (src) { data[f] = src[f]; changes.push({ label: f, from: "—", to: String(src[f]) }); }
  }
  // телефони: «+380…, +48…» — без повторів за нормалізованим номером
  const phones: string[] = [];
  const seen = new Set<string>();
  for (const l of [main, ...others]) for (const part of String(l.phone ?? "").split(/[,;/\n]/)) {
    const raw = part.trim(); if (!raw) continue;
    const k = toE164(raw) ?? (normPhone(raw) || raw);
    if (!seen.has(k)) { seen.add(k); phones.push(toE164(raw) ?? raw); }
  }
  const phone = phones.join(", ") || null;
  if ((phone ?? "") !== (main.phone ?? "")) { data.phone = phone; changes.push({ label: "phone", from: main.phone ?? "—", to: phone ?? "—" }); }
  const union = (k: "tags" | "usedServices") => { const v = [...new Set([main, ...others].flatMap((l) => l[k] ?? []))]; if (v.length !== (main[k] ?? []).length) data[k] = v; };
  union("tags"); union("usedServices");
  const gone = new Set(others.map((o) => o.id));
  const links = [...new Set([main, ...others].flatMap((l) => l.links ?? []))].filter((id) => id !== main.id && !gone.has(id));
  if (links.join() !== (main.links ?? []).join()) data.links = links;
  const notes = others.filter((o) => !empty(o.comment) && o.comment!.trim() !== (main.comment ?? "").trim()).map((o) => `З ліда #${o.number}: ${o.comment!.trim()}`);
  if (notes.length) data.comment = [main.comment?.trim(), ...notes].filter(Boolean).join("\n\n");
  const cf = { ...((main.customFields as Record<string, unknown>) ?? {}) };
  let cfChanged = false;
  for (const o of others) for (const [k, v] of Object.entries((o.customFields as Record<string, unknown>) ?? {})) if (empty(cf[k]) && !empty(v)) { cf[k] = v; cfChanged = true; }
  if (cfChanged) data.customFields = cf;
  return { data, changes };
}

export type LeadWeight = { id: string; payments: number; messages: number; calls: number; createdAt: string };
/** кого запропонувати основним: з оплатами, далі з найбільшою історією, далі найстаріший */
export function suggestMain(w: LeadWeight[]): string {
  return [...w].sort((a, b) => b.payments - a.payments || (b.messages + b.calls) - (a.messages + a.calls) || a.createdAt.localeCompare(b.createdAt))[0]?.id ?? "";
}

export type GroupView = {
  key: string; by: ("phone" | "telegram")[]; suggested: string;
  leads: { id: string; number: number; name: string; phone: string | null; telegram: string | null; email: string | null; status: string; funnelId: string | null; createdAt: string; closed: boolean; payments: number; messages: number; calls: number; canMerge: boolean }[];
};

export type MergedView = { id: string; mainId: string; mainNumber: number | null; mainName: string | null; numbers: number[]; names: string[]; actor: string; at: string; purgeAt: string };
