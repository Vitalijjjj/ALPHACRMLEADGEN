// ФОП taxes by calendar month — calculation, accountant's sums, payments, the 9th-of-the-month notice.
import { db } from "@/lib/db";
import { getFinance, rateOn } from "@/lib/financeServer";
import { ACQUIRING, CONV_CAT, TAX6_CAT, WD_CAT, withFxDiff, type FinanceSettings, type FopTax } from "@/lib/finance";
import { kyivDateTime } from "@/lib/leadIntake";
import { sendTelegram } from "@/lib/telegram";
import {
  GROUP3_RATES, LEGACY_TAX6, TAX_LEDGER_KEY, TAX_LINE_KEYS, TAX_LINE_LABEL, TAX_MONTHLY_FROM, TAXPAY_PREFIX, ledgerKey, monthName, payMarker, r2, splitLegacy6, taxStatus,
  type FopTaxMonth, type TaxIncome, type TaxLine, type TaxLineKey,
} from "@/lib/fopTaxes";

type LedgerEntry = Partial<Record<TaxLineKey, number>> & { note?: string; at?: string };
type Ledger = Record<string, LedgerEntry> & { _notified?: Record<string, string> };

export async function getLedger(): Promise<Ledger> {
  const row = await db.setting.findUnique({ where: { key: TAX_LEDGER_KEY } });
  return (row?.value && typeof row.value === "object" ? row.value : {}) as Ledger;
}
async function saveLedger(l: Ledger) {
  await db.setting.upsert({ where: { key: TAX_LEDGER_KEY }, create: { key: TAX_LEDGER_KEY, value: l as object }, update: { value: l as object } });
}

const kyivMonth = (d: Date) => kyivDateTime(d).date.slice(0, 7);
const nextMonth = (m: string) => { const [y, mo] = m.split("-").map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`; };
// calendar month in Kyiv → UTC range (with a day of margin; filtered by Kyiv month afterwards)
const monthRange = (m: string) => ({ gte: new Date(`${m}-01T00:00:00Z`).getTime() - 86_400_000, lt: new Date(`${nextMonth(m)}-01T00:00:00Z`).getTime() + 86_400_000 });

function linesOf(f: FopTax, base: number): { key: TaxLineKey; label: string; calc: number }[] {
  const line = (key: TaxLineKey, calc: number, rate?: number) => ({ key, calc, label: TAX_LINE_LABEL[key] + (rate ? ` ${Math.round(rate * 100)}%` : "") });
  if (f.fopGroup === 3) return [
    line("single", r2(base * GROUP3_RATES.single), GROUP3_RATES.single),
    line("military", r2(base * GROUP3_RATES.military), GROUP3_RATES.military),
    line("esv", f.esv),
  ];
  return [line("single", f.single), line("military", f.military), line("esv", f.esv)].filter((l) => l.calc > 0);
}

/** One ФОП × one calendar month. */
async function fopMonth(fin: FinanceSettings, f: FopTax, month: string, ledger: Ledger): Promise<FopTaxMonth> {
  const accIds = fin.accounts.filter((a) => a.group === f.group).map((a) => a.id);
  const range = monthRange(month);
  const txs = await db.transaction.findMany({
    where: { date: { gte: new Date(range.gte), lt: new Date(range.lt) }, OR: [{ accountId: { in: accIds } }, { recurringId: { startsWith: `${TAXPAY_PREFIX}${f.group}:${month}:` } }] },
    select: { id: true, date: true, kind: true, amount: true, currency: true, rate: true, amountUah: true, accountId: true, toAccountId: true, category: true, counterparty: true, comment: true, parentId: true, recurringId: true, lead: { select: { name: true, projectName: true, number: true } } },
    orderBy: { date: "asc" },
  });
  const inMonth = txs.filter((t) => kyivMonth(t.date) === month);
  const incomes: TaxIncome[] = [];
  for (const t of inMonth.filter((x) => x.kind === "income" && accIds.includes(x.accountId))) {
    const rate = t.currency === "UAH" ? 1 : await rateOn(t.currency, t.date);
    // acquiring comes in net of the bank's fee — the tax is on what the client paid («Еквайринг: загалом 890 ₴, комісія…»)
    const gross = t.category === ACQUIRING ? Number(/загалом\s+([\d\s\u00a0]+(?:[.,]\d+)?)/i.exec(t.comment ?? "")?.[1]?.replace(/[\s\u00a0]/g, "").replace(",", ".")) : NaN;
    const amount = Number.isFinite(gross) && gross >= t.amount ? gross : t.amount;
    incomes.push({
      id: t.id, date: kyivDateTime(t.date).date, amount, currency: t.currency, rate, uah: r2(amount * rate),
      account: fin.accounts.find((a) => a.id === t.accountId)?.name ?? "",
      who: t.lead?.projectName || t.lead?.name || t.counterparty || t.comment || "",
    });
  }
  const base = r2(incomes.reduce((s, x) => s + x.uah, 0));
  const out = inMonth.filter((t) => t.kind === "transfer" && accIds.includes(t.accountId));
  // conversions are linked to the income they sell (it may be from an earlier month) → fetch those too
  const parentIds = out.map((t) => t.parentId).filter((x): x is string => !!x);
  const parents = parentIds.length ? await db.transaction.findMany({ where: { id: { in: parentIds } }, select: { id: true, date: true, kind: true, amount: true, currency: true, rate: true, amountUah: true, accountId: true } }) : [];
  const fx = withFxDiff([...parents, ...out.map((t) => ({ ...t, parentId: t.parentId ?? undefined }))]).filter((t) => out.some((o) => o.id === t.id));
  const moved = {
    conv: r2(out.filter((t) => t.category === CONV_CAT).reduce((s, t) => s + t.amountUah, 0)),
    wd: r2(out.filter((t) => t.category === WD_CAT).reduce((s, t) => s + t.amountUah, 0)),
    fx: r2(fx.reduce((s, t) => s + ((t as { fxDiff?: number }).fxDiff ?? 0), 0)),
  };
  // payments for this month may be made any time later — look them up by marker, not by date
  const pays = await db.transaction.findMany({ where: { kind: "tax", recurringId: { startsWith: `${TAXPAY_PREFIX}${f.group}:${month}:` } }, select: { amountUah: true, recurringId: true } });
  const paidOf = (key: TaxLineKey) => r2(pays.reduce((s, p) => {
    if (p.recurringId === payMarker(f.group, month, key)) return s + p.amountUah;
    if (p.recurringId === payMarker(f.group, month, LEGACY_TAX6) && key !== "esv") return s + splitLegacy6(p.amountUah)[key];
    return s;
  }, 0));
  const entry = ledger[ledgerKey(f.group, month)] ?? {};
  const lines: TaxLine[] = linesOf(f, base).map((l) => ({
    key: l.key, label: l.label, calc: l.calc,
    accountant: typeof entry[l.key] === "number" ? (entry[l.key] as number) : null,
    paid: paidOf(l.key),
  }));
  const today = kyivDateTime(new Date()).date;
  const closed = today.slice(0, 7) > month;
  const m: FopTaxMonth = {
    group: f.group, fopGroup: f.fopGroup, month, closed, due: `${nextMonth(month)}-09`, base, incomes, moved, lines,
    calc: r2(lines.reduce((s, l) => s + l.calc, 0)),
    accountant: lines.every((l) => l.accountant == null) ? null : r2(lines.reduce((s, l) => s + (l.accountant ?? 0), 0)),
    paid: r2(lines.reduce((s, l) => s + l.paid, 0)),
    payAccountId: f.accountId, note: entry.note ?? "", status: "open",
  };
  m.status = taxStatus(m);
  return m;
}

/** Every active ФОП × every month from TAX_MONTHLY_FROM to the current one (newest first). */
export async function taxMonths(): Promise<FopTaxMonth[]> {
  const fin = await getFinance();
  const ledger = await getLedger();
  const now = kyivMonth(new Date());
  const months: string[] = [];
  for (let m = TAX_MONTHLY_FROM; m <= now && months.length < 60; m = nextMonth(m)) months.push(m);
  const out: FopTaxMonth[] = [];
  for (const m of months.reverse()) for (const f of fin.fops.filter((x) => x.active)) out.push(await fopMonth(fin, f, m, ledger));
  return out;
}

export async function saveAccountant(group: string, month: string, values: Partial<Record<TaxLineKey, number | null>>, note?: string) {
  const ledger = await getLedger();
  const k = ledgerKey(group, month);
  const cur: LedgerEntry = { ...(ledger[k] ?? {}) };
  for (const key of TAX_LINE_KEYS) {
    if (!(key in values)) continue;
    const v = values[key];
    if (v == null || !Number.isFinite(v)) delete cur[key];
    else cur[key] = r2(v);
  }
  if (note !== undefined) cur.note = note.trim();
  cur.at = new Date().toISOString();
  ledger[k] = cur;
  await saveLedger(ledger);
}

async function payContext(group: string, month: string, accountId: string) {
  const fin = await getFinance();
  const f = fin.fops.find((x) => x.group === group);
  if (!f) throw new Error("Немає такого ФОП");
  if (!fin.accounts.some((a) => a.id === accountId)) throw new Error("Немає такого рахунку");
  return { f, m: await fopMonth(fin, f, month, await getLedger()) };
}

// 3 група: both income taxes stay in the «Податок 6%» category, so P&L shows them in one row as before
function taxOp(f: FopTax, month: string, l: TaxLine, amount: number, date: Date, accountId: string) {
  return {
    date, kind: "tax", amount, currency: "UAH", rate: 1, amountUah: amount, accountId,
    counterparty: "ДПС", category: f.fopGroup === 3 && l.key !== "esv" ? TAX6_CAT : TAX_LINE_LABEL[l.key],
    comment: `${f.group} · ${l.label} за ${monthName(month)}`, recurringId: payMarker(f.group, month, l.key), createdBy: "Податки ФОП",
  };
}

/** «Сплачено»: one «Податок» operation per line — the accountant's sum (else the CRM's), minus what's already paid. */
export async function payMonth(group: string, month: string, date: Date, accountId: string): Promise<number> {
  const { f, m } = await payContext(group, month, accountId);
  let made = 0;
  for (const l of m.lines) {
    const left = r2((l.accountant ?? l.calc) - l.paid);
    if (left <= 0.009) continue;
    await db.transaction.create({ data: taxOp(f, month, l, left, date, accountId) });
    made++;
  }
  return made;
}

/**
 * «Сплатив фактично»: the owner types how much really went for one line.
 * More than recorded → a new operation for the difference (date / account from the form);
 * less → the line's newest operations are reduced or removed (0 = nothing was paid).
 */
export async function setPaid(group: string, month: string, key: TaxLineKey, total: number, date: Date, accountId: string): Promise<void> {
  const { f, m } = await payContext(group, month, accountId);
  const line = m.lines.find((l) => l.key === key);
  if (!line) throw new Error("Немає такого податку");
  const delta = r2(total - line.paid);
  if (delta > 0.009) {
    await db.transaction.create({ data: taxOp(f, month, line, delta, date, accountId) });
    return;
  }
  if (delta >= -0.009) return;
  await db.$transaction(async (tx) => {
    // an old combined «6%» operation becomes two (5% and 1%) before one of them can be reduced
    if (key !== "esv") {
      const old = await tx.transaction.findMany({ where: { kind: "tax", recurringId: payMarker(group, month, LEGACY_TAX6) } });
      for (const t of old) {
        const parts = splitLegacy6(t.amountUah);
        for (const l of m.lines.filter((x) => x.key !== "esv")) {
          const k = l.key as "single" | "military";
          const data = taxOp(f, month, l, parts[k], t.date, t.accountId);
          if (k === "single") await tx.transaction.update({ where: { id: t.id }, data: { ...data, createdBy: t.createdBy } });
          else await tx.transaction.create({ data });
        }
      }
    }
    let cut = -delta;
    const ops = await tx.transaction.findMany({ where: { kind: "tax", recurringId: payMarker(group, month, key) }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] });
    for (const op of ops) {
      if (cut <= 0.009) break;
      const rest = r2(op.amountUah - cut);
      if (rest <= 0.009) await tx.transaction.delete({ where: { id: op.id } });
      else await tx.transaction.update({ where: { id: op.id }, data: { amount: rest, amountUah: rest } });
      cut = r2(cut - op.amountUah);
    }
  });
}

const money = (v: number) => `${v.toLocaleString("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ /g, " ")} ₴`;

function paidNote(paid: number, target: number): string {
  if (!paid) return "";
  const d = r2(paid - target);
  return ` · сплачено ${money(paid)}${Math.abs(d) < 0.01 ? "" : ` (різниця ${d > 0 ? "+" : "−"}${money(Math.abs(d))})`}`;
}

// public address of the CRM for the button (Telegram refuses localhost links)
function appUrl(): string {
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const url = (process.env.APP_URL || (prod ? `https://${prod}` : process.env.NEXTAUTH_URL) || "").replace(/\/+$/, "");
  return url.startsWith("https://") ? url : "";
}

/** From the 9th: one Telegram message per month with the taxes of the previous month. Safe to call often. */
export async function runTaxNotice(): Promise<boolean> {
  const today = kyivDateTime(new Date()).date;
  if (Number(today.slice(8, 10)) < 9) return false;
  const [y, mo] = today.slice(0, 7).split("-").map(Number);
  const prev = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
  if (prev < TAX_MONTHLY_FROM) return false;
  const ledger = await getLedger();
  if (ledger._notified?.[prev]) return false;
  const all = (await taxMonths()).filter((m) => m.month === prev);
  if (!all.length) return false;
  const text = [
    `<b>Податки за ${monthName(prev)}</b>`,
    ...all.map((m) => [
      ``,
      `<b>${m.group}</b>${m.fopGroup === 3 ? ` · дохід ${money(m.base)}` : ""}`,
      ...m.lines.map((l) => `${l.label}: ${money(l.calc)}${paidNote(l.paid, l.accountant ?? l.calc)}`),
      `Разом: <b>${money(m.calc)}</b>`,
    ].join("\n")),
    ``,
    `Заплатиш — натисни кнопку і внеси в «Сплатив», скільки фактично пішло. CRM покаже різницю.`,
  ].join("\n");
  const url = appUrl();
  const sent = await sendTelegram(text, url ? [{ text: "Внести, скільки сплатив", url: `${url}/pnl/taxes` }] : undefined);
  if (sent) {
    ledger._notified = { ...(ledger._notified ?? {}), [prev]: new Date().toISOString() };
    await saveLedger(ledger);
  }
  return sent;
}
