// ФОП taxes by calendar month — calculation, accountant's sums, payments, the 9th-of-the-month notice.
import { db } from "@/lib/db";
import { getFinance, rateOn } from "@/lib/financeServer";
import { ACQUIRING, CONV_CAT, WD_CAT, withFxDiff, type FinanceSettings, type FopTax } from "@/lib/finance";
import { kyivDateTime } from "@/lib/leadIntake";
import { sendTelegram } from "@/lib/telegram";
import {
  TAX_LEDGER_KEY, TAX_LINE_LABEL, TAX_MONTHLY_FROM, TAXPAY_PREFIX, ledgerKey, monthName, payMarker, r2, taxStatus,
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

function linesOf(f: FopTax, base: number): { key: TaxLineKey; calc: number }[] {
  if (f.fopGroup === 3) return [{ key: "tax6", calc: r2(base * 0.06) }, { key: "esv", calc: f.esv }];
  return [{ key: "single", calc: f.single }, { key: "military", calc: f.military }, { key: "esv", calc: f.esv }].filter((l) => l.calc > 0) as { key: TaxLineKey; calc: number }[];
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
  const entry = ledger[ledgerKey(f.group, month)] ?? {};
  const lines: TaxLine[] = linesOf(f, base).map((l) => ({
    key: l.key, label: TAX_LINE_LABEL[l.key], calc: l.calc,
    accountant: typeof entry[l.key] === "number" ? (entry[l.key] as number) : null,
    paid: r2(pays.filter((p) => p.recurringId === payMarker(f.group, month, l.key)).reduce((s, p) => s + p.amountUah, 0)),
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
  for (const key of Object.keys(TAX_LINE_LABEL) as TaxLineKey[]) {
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

/** «Сплачено»: one «Податок» operation per line — the accountant's sum (else the CRM's), minus what's already paid. */
export async function payMonth(group: string, month: string, date: Date, accountId: string): Promise<number> {
  const fin = await getFinance();
  const f = fin.fops.find((x) => x.group === group);
  if (!f) throw new Error("Немає такого ФОП");
  if (!fin.accounts.some((a) => a.id === accountId)) throw new Error("Немає такого рахунку");
  const m = await fopMonth(fin, f, month, await getLedger());
  let made = 0;
  for (const l of m.lines) {
    const left = r2((l.accountant ?? l.calc) - l.paid);
    if (left <= 0.009) continue;
    await db.transaction.create({
      data: {
        date, kind: "tax", amount: left, currency: "UAH", rate: 1, amountUah: left, accountId,
        counterparty: "ДПС", category: l.key === "tax6" ? TAX_LINE_LABEL.tax6 : l.label,
        comment: `${group} · ${l.label} за ${monthName(month)}`, recurringId: payMarker(group, month, l.key), createdBy: "Податки ФОП",
      },
    });
    made++;
  }
  return made;
}

const money = (v: number) => `${v.toLocaleString("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ /g, " ")} ₴`;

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
      ...m.lines.map((l) => `${l.label}: ${money(l.calc)}${l.paid ? " (сплачено)" : ""}`),
      `Разом: <b>${money(m.calc)}</b>`,
    ].join("\n")),
    ``,
    `Внеси суму від бухгалтера в CRM → Облік → Податки, і CRM звірить.`,
  ].join("\n");
  const sent = await sendTelegram(text);
  if (sent) {
    ledger._notified = { ...(ledger._notified ?? {}), [prev]: new Date().toISOString() };
    await saveLedger(ledger);
  }
  return sent;
}
