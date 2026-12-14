// Kinds of relations between leads (pure, client-safe: no node imports) — used by the server rules and by the list / card UI.
export type RelKind = "repeat_sale" | "after_loss" | "duplicate" | "group";
export const REL_KINDS: RelKind[] = ["repeat_sale", "after_loss", "duplicate", "group"];
export const REL_LABEL: Record<RelKind, string> = { repeat_sale: "Повторний продаж", after_loss: "Після програшу", duplicate: "Дубль", group: "Пов'язано" };
export const isRelKind = (v: unknown): v is RelKind => typeof v === "string" && (REL_KINDS as string[]).includes(v);

/** how a lead is named from the side of the MAIN lead (the older one): «Попередня угода» for a repeat sale, «Основна угода» for a duplicate */
export const REL_MAIN_LABEL: Record<RelKind, string> = { repeat_sale: "Попередня угода", after_loss: "Попередня угода", duplicate: "Основна угода", group: "Пов'язано" };
/** the label of a lead in a relation: the related (newer / duplicate) side or the main side */
export const relLabel = (kind: RelKind, role: "related" | "main") => (role === "related" ? REL_LABEL[kind] : REL_MAIN_LABEL[kind]);
