"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronDown, Clock, Receipt, Loader2 } from "lucide-react";
import { toast, toastError } from "@/components/ui/toast";
import { ask } from "@/components/ui/dialogs";
import Select from "@/components/finance/Select";
import { FIN_KEY, TX_KEY, useFinance } from "@/components/finance/useFinance";
import { accountShort, fmtMoney } from "@/lib/finance";
import { monthName, r2, type FopTaxMonth, type TaxLine } from "@/lib/fopTaxes";
import { kyivDateTime } from "@/lib/leadIntake";

export const TAXES_KEY = ["fop-taxes"];
const money = (v: number) => fmtMoney(v, "UAH", 2);
const card = "bg-[var(--surface)] border border-[var(--border)] rounded-xl";
const inp =
  "w-28 px-2 py-1 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-sm text-right text-[var(--text)] tabular-nums outline-none focus:border-[var(--accent)] transition-colors";

const STATUS: Record<FopTaxMonth["status"], { label: string; color: string; Icon: typeof Check }> = {
  open: { label: "Місяць триває", color: "#94a3b8", Icon: Clock },
  wait: { label: "Чекає суми від бухгалтера", color: "#eab308", Icon: Clock },
  diff: { label: "Розбіжність з бухгалтером", color: "#ef4444", Icon: AlertTriangle },
  ready: { label: "Збігається — можна платити", color: "#38bdf8", Icon: Check },
  paid: { label: "Сплачено", color: "#22c55e", Icon: Check },
};

const parseNum = (s: string) => {
  const t = s.replace(/\s/g, "").replace(",", ".");
  return t === "" ? null : Number(t);
};

function AmountInput({ value, placeholder, label, onSave }: { value: number | null; placeholder: string; label: string; onSave: (v: number | null) => void }) {
  const [v, setV] = useState(value == null ? "" : String(value));
  return (
    <input
      className={inp}
      inputMode="decimal"
      placeholder={placeholder}
      aria-label={label}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        const n = parseNum(v);
        if (n !== null && (!Number.isFinite(n) || n < 0)) return toastError("Сума має бути числом");
        if ((n ?? null) !== value) onSave(n === null ? null : r2(n));
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

function FopCard({ m }: { m: FopTaxMonth }) {
  const qc = useQueryClient();
  const { fin } = useFinance();
  const [showIncomes, setShowIncomes] = useState(false);
  const [payDate, setPayDate] = useState(kyivDateTime(new Date()).date);
  const [payFrom, setPayFrom] = useState(m.payAccountId);
  const [busy, setBusy] = useState(false);
  const st = STATUS[m.status];
  const target = (l: TaxLine) => l.accountant ?? l.calc;
  const left = r2(m.lines.reduce((s, l) => s + Math.max(0, target(l) - l.paid), 0));
  const diff = m.accountant == null ? null : r2(m.accountant - m.calc);
  // paid vs what had to be paid — only for the lines where something is paid
  const paidDiff = m.paid ? r2(m.lines.reduce((s, l) => s + (l.paid ? l.paid - target(l) : 0), 0)) : null;

  async function savePaid(l: TaxLine, paid: number) {
    const res = await fetch("/api/finance/taxes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ group: m.group, month: m.month, key: l.key, paid, date: payDate, accountId: payFrom }) });
    if (!res.ok) toastError((await res.json().catch(() => ({}))).error ?? "Не зберіглось");
    else toast({ kind: "success", title: `${l.label}: сплачено ${money(paid)}`, text: monthName(m.month) });
    for (const k of [TAXES_KEY, TX_KEY, FIN_KEY]) qc.invalidateQueries({ queryKey: k });
  }

  async function save(values: Record<string, number | null>, note?: string) {
    // optimistic: put the number in right away
    qc.setQueryData<FopTaxMonth[]>(TAXES_KEY, (list) => list?.map((x) => x.group === m.group && x.month === m.month
      ? { ...x, lines: x.lines.map((l) => (l.key in values ? { ...l, accountant: values[l.key] } : l)), ...(note !== undefined ? { note } : {}) }
      : x));
    const res = await fetch("/api/finance/taxes", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ group: m.group, month: m.month, values, note }) });
    if (!res.ok) toastError("Не зберіглось");
    qc.invalidateQueries({ queryKey: TAXES_KEY });
  }

  async function pay() {
    const from = fin.accounts.find((a) => a.id === payFrom);
    if (!from) return toastError("Вибери рахунок, з якого платив");
    const unconfirmed = m.lines.some((l) => l.accountant == null);
    const ok = await ask(
      `Записати сплату ${money(left)} за ${monthName(m.month)} (${m.group}) з рахунку «${from.name}», ${payDate.split("-").reverse().join(".")}?` +
        (unconfirmed ? "\n\nДе немає суми від бухгалтера — візьметься розрахунок CRM." : ""),
      { title: "Податки сплачено", confirmLabel: "Сплачено" },
    );
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch("/api/finance/taxes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ group: m.group, month: m.month, date: payDate, accountId: payFrom }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? String(res.status));
      toast({ kind: "success", title: "Сплату записано", text: `${money(left)} · ${monthName(m.month)}` });
      for (const k of [TAXES_KEY, TX_KEY, FIN_KEY]) qc.invalidateQueries({ queryKey: k });
    } catch (e) {
      toastError(e instanceof Error ? e.message : "Не вийшло");
    } finally {
      setBusy(false);
    }
  }

  const accOptions = fin.accounts.filter((a) => !a.archived && a.currency === "UAH").map((a) => ({ value: a.id, label: accountShort(a), sub: a.group }));

  return (
    <div className={`${card} p-3 sm:p-4`}>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <span className="text-sm font-semibold text-[var(--text)]">{m.group}</span>
        <span className="text-[11px] text-[var(--text-dim)]">{m.fopGroup} група</span>
        <span className="ml-auto flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium" style={{ color: st.color, background: `${st.color}1a` }}>
          <st.Icon size={12} /> {st.label}
        </span>
      </div>

      {m.fopGroup === 3 && (
        <div className="mb-3 text-xs text-[var(--text-muted)]">
          <button onClick={() => setShowIncomes(!showIncomes)} className="inline-flex items-center gap-1 hover:text-[var(--text)] cursor-pointer">
            Дохід за місяць: <b className="text-[var(--text)] tabular-nums">{money(m.base)}</b> · {m.incomes.length} надходжень
            <ChevronDown size={13} className={`transition-transform duration-200 ${showIncomes ? "rotate-180" : ""}`} />
          </button>
          {(m.moved.conv > 0 || m.moved.wd > 0) && (
            <div className="mt-0.5 text-[var(--text-dim)]">
              Конвертовано {money(m.moved.conv)} · виведено {money(m.moved.wd)}
              {m.moved.fx ? <> · курсова різниця <span style={{ color: m.moved.fx < 0 ? "#f87171" : "#4ade80" }}>{money(m.moved.fx)}</span></> : null}
              {" "}— на податок не впливає, рахується тільки дохід
            </div>
          )}
          {showIncomes && (
            <div className="mt-2 rounded-lg border border-[var(--border)] overflow-hidden">
              {m.incomes.length === 0 && <div className="px-3 py-2 text-[var(--text-dim)]">Надходжень не було</div>}
              {m.incomes.map((x) => (
                <div key={x.id} className="flex items-center gap-3 px-3 py-1.5 border-b border-[var(--border)] last:border-0">
                  <span className="tabular-nums text-[var(--text-dim)] w-12 shrink-0">{x.date.slice(8, 10)}.{x.date.slice(5, 7)}</span>
                  <span className="truncate flex-1 text-[var(--text-muted)]">{x.who || x.account}</span>
                  {x.currency !== "UAH" && <span className="tabular-nums text-[var(--text-dim)] whitespace-nowrap">{fmtMoney(x.amount, x.currency, 2)} × {x.rate.toFixed(4)}</span>}
                  <span className="tabular-nums text-[var(--text)] w-28 text-right">{money(x.uah)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-[10px] uppercase tracking-wide text-[var(--text-dim)]">
              <th className="text-left font-medium pb-1.5">Податок</th>
              <th className="text-right font-medium pb-1.5">Рахує CRM</th>
              <th className="text-right font-medium pb-1.5 pl-3">Каже бухгалтер</th>
              <th className="text-right font-medium pb-1.5 pl-3">Різниця</th>
              <th className="text-right font-medium pb-1.5 pl-3">Сплатив фактично</th>
              <th className="text-right font-medium pb-1.5 pl-3">Різниця</th>
            </tr>
          </thead>
          <tbody>
            {m.lines.map((l) => {
              const d = l.accountant == null ? null : r2(l.accountant - l.calc);
              const pd = l.paid ? r2(l.paid - target(l)) : null;
              return (
                <tr key={l.key} className="border-t border-[var(--border)]">
                  <td className="py-1.5 text-[var(--text-muted)]">{l.label}</td>
                  <td className="py-1.5 text-right tabular-nums text-[var(--text)]">{money(l.calc)}</td>
                  <td className="py-1.5 text-right pl-3"><AmountInput key={`${l.key}${l.accountant}`} value={l.accountant} placeholder={l.calc.toFixed(2)} label={`${l.label}: сума від бухгалтера`} onSave={(v) => save({ [l.key]: v })} /></td>
                  <td className="py-1.5 text-right pl-3 tabular-nums" style={{ color: d == null ? "var(--text-dim)" : Math.abs(d) < 1 ? "#4ade80" : "#f87171" }}>
                    {d == null ? "—" : Math.abs(d) < 1 ? "✓" : `${d > 0 ? "+" : ""}${money(d)}`}
                  </td>
                  <td className="py-1.5 text-right pl-3"><AmountInput key={`p${l.key}${l.paid}`} value={l.paid || null} placeholder="0.00" label={`${l.label}: сплатив фактично`} onSave={(v) => savePaid(l, v ?? 0)} /></td>
                  <td className="py-1.5 text-right pl-3 tabular-nums" style={{ color: pd == null ? "var(--text-dim)" : Math.abs(pd) < 1 ? "#4ade80" : "#f87171" }}>
                    {pd == null ? "—" : Math.abs(pd) < 0.01 ? "✓" : `${pd > 0 ? "+" : ""}${money(pd)}`}
                  </td>
                </tr>
              );
            })}
            <tr className="border-t border-[var(--border)] font-semibold">
              <td className="py-1.5 text-[var(--text)]">Разом</td>
              <td className="py-1.5 text-right tabular-nums text-[var(--text)]">{money(m.calc)}</td>
              <td className="py-1.5 text-right pl-3 tabular-nums text-[var(--text)]">{m.accountant == null ? "—" : money(m.accountant)}</td>
              <td className="py-1.5 text-right pl-3 tabular-nums" style={{ color: diff == null ? "var(--text-dim)" : Math.abs(diff) < 1 ? "#4ade80" : "#f87171" }}>
                {diff == null ? "—" : Math.abs(diff) < 1 ? "збігається" : `${diff > 0 ? "+" : ""}${money(diff)}`}
              </td>
              <td className="py-1.5 text-right pl-3 tabular-nums text-[var(--text)]">{m.paid ? money(m.paid) : "—"}</td>
              <td className="py-1.5 text-right pl-3 tabular-nums" style={{ color: paidDiff == null ? "var(--text-dim)" : Math.abs(paidDiff) < 1 ? "#4ade80" : "#f87171" }}>
                {paidDiff == null ? "—" : Math.abs(paidDiff) < 0.01 ? "✓" : `${paidDiff > 0 ? "+" : ""}${money(paidDiff)}`}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {m.status === "diff" && (
        <div className="mt-2 text-xs text-[#f87171]">
          Бухгалтер {diff! > 0 ? "рахує більше" : "рахує менше"} на {money(Math.abs(diff!))}. Перевір надходження вище: можливо, якась оплата не внесена в CRM або внесена не на той ФОП / не тим місяцем.
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
          placeholder="Нотатка (що сказав бухгалтер, номер платіжки…)"
          defaultValue={m.note}
          key={`n${m.note}`}
          onBlur={(e) => e.target.value.trim() !== m.note && save({}, e.target.value)}
        />
        <>
            <input type="date" aria-label="Дата сплати" value={payDate} onChange={(e) => setPayDate(e.target.value)}
              className="px-2 py-1.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-xs text-[var(--text)] outline-none focus:border-[var(--accent)] [color-scheme:dark]" />
            <div className="w-48"><Select value={payFrom} onChange={setPayFrom} options={accOptions} variant="small" /></div>
            {left > 0.009 && m.status !== "paid" && <button onClick={pay} disabled={busy}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent)] text-white hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60">
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Receipt size={13} />} Сплачено · {money(left)}
            </button>}
        </>
      </div>
    </div>
  );
}

export default function TaxesTab() {
  const q = useQuery({
    queryKey: TAXES_KEY,
    queryFn: async (): Promise<FopTaxMonth[]> => {
      const res = await fetch("/api/finance/taxes");
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
  });
  const list = q.data ?? [];
  const months = [...new Set(list.map((m) => m.month))];

  return (
    <div className="space-y-5">
      <p className="text-xs text-[var(--text-muted)] max-w-3xl">
        9-го CRM рахує податки кожного ФОП за попередній календарний місяць і пише в Telegram. 3 група: єдиний податок 5% і військовий збір 1% з усього, що прийшло
        на ФОП (валюта — за курсом НБУ на день надходження), плюс ЄСВ. 2 група: фіксовані суми з налаштувань ФОП. Внеси суми, які назвав
        бухгалтер — CRM покаже розбіжність. Кнопка «Сплачено» записує в кешфлоу всю суму; якщо заплатив іншу —
        впиши в «Сплатив фактично» (з дати й рахунку, що під таблицею), і CRM покаже різницю.
      </p>
      {q.isLoading && <div className="text-sm text-[var(--text-dim)] flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Рахую…</div>}
      {q.isError && <div className="text-sm text-[#f87171]">Не вдалося завантажити податки</div>}
      {months.map((month) => (
        <section key={month} className="space-y-2">
          <h2 className="text-sm font-semibold text-[var(--text)] capitalize">
            {monthName(month)}
            <span className="ml-2 text-xs font-normal text-[var(--text-dim)]">
              {list.find((m) => m.month === month)!.closed ? `до сплати з ${list.find((m) => m.month === month)!.due.split("-").reverse().join(".")}` : "попередній розрахунок, місяць ще триває"}
            </span>
          </h2>
          {list.filter((m) => m.month === month).map((m) => <FopCard key={`${m.group}${m.month}`} m={m} />)}
        </section>
      ))}
    </div>
  );
}
