// Журнал змін (owner, 22.12): who created / changed / deleted a payment and what happened to a project — with names and times.
// Pure part: entry texts and field-by-field changes. Stored in the lazy table «AuditLog» (auditLogServer.ts).
import { TX_META, fmtMoney, type TxKind } from "@/lib/finance";
import type { CrmSettings } from "@/lib/crmSettings";

export type AuditEntity = "tx" | "lead" | "stages" | "chat";
export type AuditAction = "create" | "update" | "delete" | "link" | "merge";
export interface AuditChange { label: string; from: string; to: string }
export interface AuditEntry {
  id: string; at: string; actor: string; entity: AuditEntity; entityId: string; leadId: string | null;
  action: AuditAction; summary: string; changes: AuditChange[];
}

export const ACTION_LABEL: Record<AuditAction, string> = { create: "створив", update: "змінив", delete: "видалив", link: "прив’язав", merge: "об’єднав" };

const money = (v: number, cur: string) => fmtMoney(v, cur, Math.round(v * 100) % 100 ? 2 : 0);
const day = (d: Date | string | null | undefined) => {
  if (!d) return "—";
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? "—" : x.toLocaleDateString("uk-UA", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Kyiv" });
};
const txt = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));

export interface TxShape {
  kind: string; amount: number; currency: string; date: Date | string; accountId: string; toAccountId?: string | null;
  leadId: string | null; projectId: string | null; stageId: string | null; counterparty: string | null; comment: string | null; category: string | null;
}
export interface TxNames { account: (id: string | null | undefined) => string; lead: (id: string | null | undefined) => string; project?: (id: string | null | undefined) => string }

const kindLabel = (k: string) => TX_META[k as TxKind]?.label ?? k;

/** «Оплата 7 031,08 ₴ · ФОП Віталій · Проєкт #742» */
export function txSummary(t: TxShape, n: TxNames): string {
  return [`${kindLabel(t.kind)} ${money(t.amount, t.currency)}`, n.account(t.accountId), t.leadId ? n.lead(t.leadId) : t.projectId && n.project ? n.project(t.projectId) : "", t.counterparty ?? ""]
    .filter(Boolean).join(" · ");
}

/** what changed in an operation, field by field (only real changes) */
export function txChanges(a: TxShape, b: TxShape, n: TxNames): AuditChange[] {
  const out: AuditChange[] = [];
  const add = (label: string, from: string, to: string) => { if (from !== to) out.push({ label, from, to }); };
  add("Тип", kindLabel(a.kind), kindLabel(b.kind));
  add("Сума", money(a.amount, a.currency), money(b.amount, b.currency));
  add("Дата", day(a.date), day(b.date));
  add("Рахунок", n.account(a.accountId), n.account(b.accountId));
  add("Куди", a.toAccountId ? n.account(a.toAccountId) : "—", b.toAccountId ? n.account(b.toAccountId) : "—");
  add("Проєкт", a.leadId ? n.lead(a.leadId) : "—", b.leadId ? n.lead(b.leadId) : "—");
  if (n.project) add("Проєкт з таблиці", a.projectId ? n.project(a.projectId) : "—", b.projectId ? n.project(b.projectId) : "—");
  add("Етап оплати", a.stageId ? "так" : "—", b.stageId ? "так" : "—");
  add("Контрагент", txt(a.counterparty), txt(b.counterparty));
  add("Коментар", txt(a.comment), txt(b.comment));
  add("Категорія", txt(a.category), txt(b.category));
  return out;
}

/** a payment was linked to a deal it didn't belong to → «прив’язав», otherwise «змінив» */
export const txUpdateAction = (a: Pick<TxShape, "leadId">, b: Pick<TxShape, "leadId">): AuditAction => (!a.leadId && b.leadId ? "link" : "update");

// Lead / project fields worth a line in the log (technical ones — dates of reminders, calendar status — are left out)
export const LEAD_FIELD_LABELS: Record<string, string> = {
  name: "Контакт", projectName: "Назва проєкту", payer: "Платник", phone: "Телефон", email: "Email", instagram: "Instagram", telegram: "Telegram",
  source: "Джерело", sourceDetail: "Деталі джерела", geo: "Гео", niche: "Ніша", amount: "Сума", currency: "Валюта", status: "Стадія",
  service: "Послуга", projectDeadline: "Дедлайн проєкту", caseUrl: "Посилання на проєкт", funnelId: "Воронка", closeReason: "Причина закриття",
  partnerId: "Партнер", budget: "Бюджет", kpAt: "Дата КП",
};

/** changes of a lead update: `data` is what the route writes, `before` the stored lead; `labels` turn ids (stage, funnel) into names */
export function leadChanges(before: Record<string, unknown>, data: Record<string, unknown>, labels: { stage?: (id: string) => string; funnel?: (id: string | null) => string } = {}): AuditChange[] {
  const show = (k: string, v: unknown): string => {
    if (v === null || v === undefined || v === "") return "—";
    if (k === "status" && labels.stage) return labels.stage(String(v));
    if (k === "funnelId" && labels.funnel) return labels.funnel(v ? String(v) : null);
    if (v instanceof Date) return day(v);
    return String(v);
  };
  const out: AuditChange[] = [];
  for (const [k, label] of Object.entries(LEAD_FIELD_LABELS)) {
    if (!(k in data)) continue;
    const from = show(k, before[k]), to = show(k, data[k]);
    if (from !== to) out.push({ label, from, to });
  }
  return out;
}

export interface StageShape { id?: string; idx?: number; title?: string | null; amount: number; dueDate?: Date | string | null }
const stageLine = (s: StageShape, cur: string) => [money(s.amount, cur), s.title?.trim() || "", s.dueDate ? `до ${day(s.dueDate)}` : ""].filter(Boolean).join(" · ");

/** «Графік оплат»: the whole list before → after (only when it really changed) */
export function stagesChanges(before: StageShape[], after: StageShape[], cur: string): AuditChange[] {
  const a = before.map((s) => stageLine(s, cur)), b = after.map((s) => stageLine(s, cur));
  const out: AuditChange[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) out.push({ label: `Етап ${i + 1}`, from: a[i] ?? "—", to: b[i] ?? "—" });
  return out;
}

/** a stage id → its name in any funnel (stage ids are shared by the funnels that use them) */
export const stageLabelIn = (s: Pick<CrmSettings, "funnels">, id: string) => {
  for (const f of s.funnels) { const st = f.stages.find((x) => x.id === id); if (st) return st.label; }
  return id;
};
