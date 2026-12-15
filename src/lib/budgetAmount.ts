// «Бюджет» (raw text from a form, e.g. «200€», «500–1000€», «не знаю») → «Сума» (Lead.amount + Lead.currency).
// Only ONE number WITH a currency is ever moved; a number without a currency («500»), a range or text never is — they stay as a history entry.
// Lead.budget itself is never changed or deleted.
import { CURRENCY_SYMBOL, type Currency } from "@/lib/currency";

export type BudgetParse =
  | { kind: "single"; amount: number; currency: Currency }
  | { kind: "nocurrency" } // «500» — which currency? not moved
  | { kind: "range" }      // «500–1000€», «від 500 до 800 $»
  | { kind: "text" };      // «не знаю», «600€+», «2к$»

const CUR: [RegExp, Currency][] = [
  [/^(€|eur|euro|євро|евро|эвро)$/, "EUR"],
  [/^(\$|usd|дол|дол\.|долар|долари|доларів|долларов|dollars?)$/, "USD"],
  [/^(₴|грн|грн\.|гривня|гривні|гривень|uah)$/, "UAH"],
];
const curOf = (t: string | undefined): Currency | null => {
  if (!t) return null;
  const x = t.trim();
  for (const [re, c] of CUR) if (re.test(x)) return c;
  return null;
};
const CUR_TOKEN = "(€|\\$|₴|[a-zа-яіїєґ.]+)";
const NUM = "(\\d{1,3}(?:[ .]\\d{3})+|\\d+)(?:[.,](\\d{1,2}))?";
const SINGLE = new RegExp(`^(?:${CUR_TOKEN}\\s*)?${NUM}(?:\\s*${CUR_TOKEN})?$`, "u");
const ANY_CUR = /(€|\$|₴|\b(eur|euro|usd|uah|грн|євро|евро|дол\w*|гривн\w*)\b)/iu;

export function parseBudget(raw: string | null | undefined): BudgetParse {
  const s = (raw ?? "").replace(/[   ]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  const nums = s.match(/\d+(?:[ .]\d{3})*(?:[.,]\d{1,2})?/g) ?? [];
  const m = SINGLE.exec(s);
  if (m) {
    const [, pre, int, dec, post] = m;
    if (pre && post) return { kind: "text" };
    const amount = Number(int.replace(/[ .]/g, "")) + (dec ? Number(`0.${dec}`) : 0);
    if (!pre && !post) return amount > 0 ? { kind: "nocurrency" } : { kind: "text" };
    const currency = curOf(pre ?? post);
    if (!currency) return { kind: "text" };
    return amount > 0 ? { kind: "single", amount, currency } : { kind: "text" };
  }
  if (nums.length >= 2 && (/[-–—]|до|від|от|to/.test(s) || ANY_CUR.test(s))) return { kind: "range" };
  return { kind: "text" };
}

const fmt = (n: number) => new Intl.NumberFormat("uk-UA", { maximumFractionDigits: 2 }).format(n).replace(/ /g, " ");
export const money = (amount: number | null | undefined, currency: string | null | undefined) =>
  amount == null ? "—" : `${fmt(amount)} ${CURRENCY_SYMBOL[(currency as Currency) ?? "EUR"] ?? currency ?? ""}`.trim();

/** The marker of a processed budget (webhook or «Перенести бюджет у суму»): a history entry starting with it. */
export const BUDGET_NOTE_PREFIX = "Бюджет з форми:";
export function budgetNote(raw: string, p: BudgetParse, moved: boolean): string {
  const why = p.kind === "nocurrency" ? "без валюти" : p.kind === "range" ? "діапазон" : p.kind === "text" ? "не число" : "сума вже була";
  return moved && p.kind === "single"
    ? `${BUDGET_NOTE_PREFIX} ${raw.trim()} → Сума ${money(p.amount, p.currency)}`
    : `${BUDGET_NOTE_PREFIX} ${raw.trim()} (у суму не перенесено: ${why})`;
}

/** «Сума змінена: 500 € → 700 €» — null when nothing changed */
export const AMOUNT_NOTE_PREFIX = "Сума змінена:";
export function amountChangeNote(
  before: { amount: number | null; currency: string | null },
  after: { amount: number | null; currency: string | null },
): string | null {
  const same = before.amount === after.amount && (before.amount == null || before.currency === after.currency);
  return same ? null : `${AMOUNT_NOTE_PREFIX} ${money(before.amount, before.currency)} → ${money(after.amount, after.currency)}`;
}

/** «Перенести бюджет у суму»: what a run would do / did (budgetAmountServer.ts) */
export interface BudgetPreview {
  withBudget: number; // leads with a non-empty «Бюджет»
  hasAmount: number;  // …that already have «Сума» — not touched
  done: number;       // …already processed earlier (a «Бюджет з форми» entry exists) — not touched
  move: number;       // will get «Сума»
  noCurrency: number; // «500» — entry only
  range: number;      // «500–1000€» — entry only
  text: number;       // «не знаю», «600€+» — entry only
  examples: { move: string[]; noCurrency: string[]; range: string[]; text: string[] }; // a few distinct budget texts of each kind
}
