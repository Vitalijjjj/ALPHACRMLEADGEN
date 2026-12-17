"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronDown, Clock, Landmark, Receipt, Loader2 } from "lucide-react";
import { Connector, GROUP_WRAP } from "@/components/ui/GroupConnector";
import { fopSummary, lineDiffs, monthTotals } from "@/lib/fopTaxesView";
import { toast, toastError } from "@/components/ui/toast";
import { ask } from "@/components/ui/dialogs";
import Select from "@/components/finance/Select";
import { FIN_KEY, TX_KEY, useFinance } from "@/components/finance/useFinance";
import { accountShort, fmtMoney } from "@/lib/finance";
import { monthName, r2, type FopTaxMonth, type TaxLine } from "@/lib/fopTaxes";
import { kyivDateTime } from "@/lib/leadIntake";

export const TAXES_KEY = ["fop-taxes"];
const money = (v: number) => fmtMoney(v, "UAH", 2);
const inp =
  "w-full md:w-28 px-2 py-1 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-sm text-right text-[var(--text)] tabular-nums outline-none focus:border-[var(--accent)] transition-colors";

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

function FopRows({ m, mobile }: { m: FopTaxMonth; mobile?: boolean }) {
  const qc = useQueryClient();
  const { fin } = useFinance();
  const [showIncomes, setShowIncomes] = useState(false);
  const [payDate, setPayDate] = useState(kyivDateTime(new Date()).date);
  const [payFrom, setPayFrom] = useState(m.payAccountId);
  const [busy, setBusy] = useState(false);
  const st = STATUS[m.status];
  // left to pay / accountant − CRM / paid − to pay — the same formulas as before (src/lib/fopTaxesView.ts, tested)
  const { left, diff, paidDiff } = fopSummary(m);
  const [open, setOpen] = useState(m.status !== "paid");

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

  const tone = (v: number | null, eps = 1) => (v == null ? "var(--text-dim)" : Math.abs(v) < eps ? "#4ade80" : "#f87171");
  const diffText = (v: number | null, eps = 1, ok = "✓") => (v == null ? "—" : Math.abs(v) < eps ? ok : `${v > 0 ? "+" : ""}${money(v)}`);
  const OUT = "#fb923c"; // the cashflow colour of an expense

  if (mobile) return (
    <div className="rounded-xl border border-[var(--border)] bg-white/[0.015]">
      <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`${m.group}: ${open ? "згорнути" : "розгорнути"} податки`}
        className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left cursor-pointer">
        <span className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center" style={{ background: "#eab3081a", color: "#eab308" }}><Landmark size={14} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-[var(--text)] truncate">{m.group}</span>
          <span className="flex items-center gap-1 text-[11px]" style={{ color: st.color }}><st.Icon size={10} />{st.label}</span>
        </span>
        <span className="text-right">
          <span className="block text-sm font-semibold tabular-nums" style={{ color: OUT }}>−{money(m.calc)}</span>
          {left > 0.009 && m.status !== "paid" && <span className="block text-[10px] text-[var(--text-dim)] tabular-nums">залишилось {money(left)}</span>}
        </span>
        <ChevronDown size={14} className={`text-[var(--text-dim)] transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="pb-3 divide-y divide-white/[0.04]">
          {m.lines.map((l) => {
            const { d, pd } = lineDiffs(l);
            return (
              <div key={l.key} className="px-3 py-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] text-[var(--text-muted)]">{l.label}</span>
                  <span className="text-[13px] tabular-nums" style={{ color: OUT }}>−{money(l.calc)}</span>
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-2 text-[10px] text-[var(--text-dim)]">
                  <label className="space-y-0.5"><span className="flex justify-between">Бухгалтер <span style={{ color: tone(d) }}>{diffText(d)}</span></span>
                    <AmountInput key={`${l.key}${l.accountant}`} value={l.accountant} placeholder={l.calc.toFixed(2)} label={`${l.label}: сума від бухгалтера`} onSave={(v) => save({ [l.key]: v })} /></label>
                  <label className="space-y-0.5"><span className="flex justify-between">Сплатив <span style={{ color: tone(pd, 0.01) }}>{diffText(pd, 0.01)}</span></span>
                    <AmountInput key={`p${l.key}${l.paid}`} value={l.paid || null} placeholder="0.00" label={`${l.label}: сплатив фактично`} onSave={(v) => savePaid(l, v ?? 0)} /></label>
                </div>
              </div>
            );
          })}
          <div className="pt-1">{footer()}</div>
        </div>
      )}
    </div>
  );

  return (
    <div className={GROUP_WRAP}>
      {/* the ФОП row — like a cashflow operation: click opens / closes its lines */}
      <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`${m.group}: ${open ? "згорнути" : "розгорнути"} податки`}
        className={`w-full ${COLS} px-3 py-2.5 rounded-xl text-left cursor-pointer hover:bg-white/[0.035] transition-colors`}>
        <span className="flex items-center gap-2.5 min-w-0">
          <span className="w-7 h-7 shrink-0 rounded-lg flex items-center justify-center" style={{ background: "#eab3081a", color: "#eab308" }}><Landmark size={13} /></span>
          <span className="min-w-0">
            <span className="block text-sm font-medium text-[var(--text)] truncate">{m.group}</span>
            <span className="block text-[11px] text-[var(--text-dim)]">{m.fopGroup} група{m.fopGroup === 3 ? ` · дохід ${money(m.base)}` : ""}</span>
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5 w-fit px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap" style={{ color: st.color, background: `${st.color}1a` }}>
          <st.Icon size={11} /> <span className="hidden lg:inline">{st.label}</span><span className="lg:hidden">{st.label.split(" — ")[0]}</span>
        </span>
        <span className="text-right tabular-nums text-sm" style={{ color: OUT }}>−{money(m.calc)}</span>
        <span className="text-right tabular-nums text-sm text-[var(--text-muted)]">{m.accountant == null ? "—" : money(m.accountant)}</span>
        <span className="text-right tabular-nums text-sm" style={{ color: tone(diff) }}>{diffText(diff, 1, "збігається")}</span>
        <span className="text-right tabular-nums text-sm text-[var(--text)]">{m.paid ? money(m.paid) : "—"}</span>
        <span className="text-right tabular-nums text-sm" style={{ color: tone(paidDiff, 0.01) }}>{diffText(paidDiff, 0.01)}</span>
        <ChevronDown size={14} className={`justify-self-end text-[var(--text-dim)] transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="pb-2">
          {m.lines.map((l, i) => {
            const { d, pd } = lineDiffs(l);
            const last = i === m.lines.length - 1;
            return (
              <div key={l.key} className={`${COLS} px-3 py-1.5 items-center`}>
                <span className="flex items-center min-w-0"><Connector last={last} /><span className="ml-2 text-sm text-[var(--text-muted)] truncate">{l.label}</span></span>
                <span />
                <span className="text-right tabular-nums text-sm" style={{ color: OUT }}>−{money(l.calc)}</span>
                <span className="text-right"><AmountInput key={`${l.key}${l.accountant}`} value={l.accountant} placeholder={l.calc.toFixed(2)} label={`${l.label}: сума від бухгалтера`} onSave={(v) => save({ [l.key]: v })} /></span>
                <span className="text-right tabular-nums text-sm" style={{ color: tone(d) }}>{diffText(d)}</span>
                <span className="text-right"><AmountInput key={`p${l.key}${l.paid}`} value={l.paid || null} placeholder="0.00" label={`${l.label}: сплатив фактично`} onSave={(v) => savePaid(l, v ?? 0)} /></span>
                <span className="text-right tabular-nums text-sm" style={{ color: tone(pd, 0.01) }}>{diffText(pd, 0.01)}</span>
                <span />
              </div>
            );
          })}
          {footer()}
        </div>
      )}
    </div>
  );

  function footer() { // called as a function (not <FopFooter/>) so inputs keep focus
    return (
      <div className="px-3 pt-2 space-y-2">
        {m.fopGroup === 3 && incomes()}
        {m.status === "diff" && (
          <div className="text-xs text-[#f87171]">
            Бухгалтер {diff! > 0 ? "рахує більше" : "рахує менше"} на {money(Math.abs(diff!))}. Перевір надходження: можливо, якась оплата не внесена в CRM або внесена не на той ФОП / не тим місяцем.
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
            placeholder="Нотатка (що сказав бухгалтер, номер платіжки…)" aria-label={`${m.group}: нотатка`}
            defaultValue={m.note} key={`n${m.note}`}
            onBlur={(e) => e.target.value.trim() !== m.note && save({}, e.target.value)}
          />
          <input type="date" aria-label="Дата сплати" value={payDate} onChange={(e) => setPayDate(e.target.value)}
            className="px-2 py-1.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-xs text-[var(--text)] outline-none focus:border-[var(--accent)] [color-scheme:dark]" />
          <div className="w-48"><Select value={payFrom} onChange={setPayFrom} options={accOptions} variant="small" /></div>
          {left > 0.009 && m.status !== "paid" && <button onClick={pay} disabled={busy}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-black hover:brightness-110 transition cursor-pointer disabled:opacity-60" style={{ background: "var(--accent)" }}>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Receipt size={13} />} Сплачено · {money(left)}
          </button>}
        </div>
      </div>
    );
  }

  function incomes() {
    return (
      <div className="text-xs text-[var(--text-muted)]">
        <button onClick={() => setShowIncomes(!showIncomes)} aria-expanded={showIncomes} className="inline-flex items-center gap-1 hover:text-[var(--text)] cursor-pointer">
          Дохід за місяць: <b className="tabular-nums" style={{ color: "#4ade80" }}>+{money(m.base)}</b> · {m.incomes.length} надходжень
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
                {x.currency !== "UAH" && <span className="hidden sm:inline tabular-nums text-[var(--text-dim)] whitespace-nowrap">{fmtMoney(x.amount, x.currency, 2)} × {x.rate.toFixed(4)}</span>}
                <span className="tabular-nums w-28 text-right" style={{ color: "#4ade80" }}>+{money(x.uah)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
}

// columns of the ledger (desktop): ФОП · статус · рахує CRM · бухгалтер · різниця · сплатив · різниця · ▾
const COLS = "grid grid-cols-[minmax(200px,1.6fr)_minmax(120px,1fr)_110px_130px_110px_130px_100px_20px] gap-3 items-center";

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

  const [closedMonths, setClosedMonths] = useState<Set<string>>(new Set());
  const flip = (month: string) => setClosedMonths((x) => { const n = new Set(x); if (n.has(month)) n.delete(month); else n.add(month); return n; });

  return (
    <div className="space-y-4">
      <p className="text-xs text-[var(--text-muted)] max-w-3xl">
        9-го CRM рахує податки кожного ФОП за попередній календарний місяць і пише в Telegram. 3 група: єдиний податок 5% і військовий збір 1% з усього, що прийшло
        на ФОП (валюта — за курсом НБУ на день надходження), плюс ЄСВ. 2 група: фіксовані суми з налаштувань ФОП. Внеси суми, які назвав
        бухгалтер — CRM покаже розбіжність. Кнопка «Сплачено» записує в кешфлоу всю суму; якщо заплатив іншу —
        впиши в «Сплатив фактично» (з дати й рахунку, що під рядками), і CRM покаже різницю.
      </p>
      {q.isLoading && <div className="text-sm text-[var(--text-dim)] flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Рахую…</div>}
      {q.isError && <div className="text-sm text-[#f87171]">Не вдалося завантажити податки</div>}
      {months.map((month) => {
        const ms = list.filter((m) => m.month === month);
        const head = ms[0];
        const t = monthTotals(ms);
        const shut = closedMonths.has(month);
        return (
          <section key={month} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
            {/* month header — like a day of the cashflow: name, due date, totals; click collapses */}
            <button onClick={() => flip(month)} aria-expanded={!shut} aria-label={`${monthName(month)}: ${shut ? "розгорнути" : "згорнути"}`}
              className="w-full flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-3 text-left cursor-pointer hover:bg-white/[0.02]">
              <span className="text-sm font-semibold text-[var(--text)] first-letter:uppercase">{monthName(month)}</span>
              <span className="text-xs text-[var(--text-dim)]">{head.closed ? `до сплати з ${head.due.split("-").reverse().join(".")}` : "попередній розрахунок, місяць ще триває"}</span>
              <span className="ml-auto flex items-baseline gap-3 text-xs tabular-nums">
                <span className="text-[var(--text-dim)]">CRM <span style={{ color: "#fb923c" }}>−{money(t.calc)}</span></span>
                {t.paid > 0 && <span className="text-[var(--text-dim)]">сплачено <span className="text-[var(--text)]">{money(t.paid)}</span></span>}
                {t.left > 0.009 && <span className="text-[var(--text-dim)]">залишилось <span className="font-semibold text-[var(--text)]">{money(t.left)}</span></span>}
                <ChevronDown size={14} className={`self-center text-[var(--text-dim)] transition-transform duration-200 ${shut ? "" : "rotate-180"}`} />
              </span>
            </button>
            {!shut && (
              <>
                {/* desktop: ledger rows */}
                <div className="hidden md:block overflow-x-auto">
                  <div className="min-w-[940px] px-2 pb-2">
                    <div className={`${COLS} px-3 py-2 text-[10px] uppercase tracking-wider text-[var(--text-dim)]`}>
                      <span>ФОП / податок</span><span>Статус</span><span className="text-right">Рахує CRM</span><span className="text-right">Каже бухгалтер</span>
                      <span className="text-right">Різниця</span><span className="text-right">Сплатив фактично</span><span className="text-right">Різниця</span><span />
                    </div>
                    {ms.map((m) => <FopRows key={`${m.group}${m.month}`} m={m} />)}
                  </div>
                </div>
                {/* phone: one card per ФОП */}
                <div className="md:hidden px-2 pb-2 space-y-2">
                  {ms.map((m) => <FopRows key={`${m.group}${m.month}`} m={m} mobile />)}
                </div>
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
