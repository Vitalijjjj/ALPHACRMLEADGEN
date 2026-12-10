"use client";

// «Реклама» → «Таргет»: Facebook campaigns (spend — from the owner's sheet, the same numbers go to the cashflow) with
// Facebook vs CRM leads and the gap, targeted, invoices, sales, payback; a campaign opens into its ads.
import { Fragment, useState } from "react";
import { ChevronRight } from "lucide-react";
import { fmtMoney } from "@/lib/finance";
import type { FbLine, FbMetrics, FbReport } from "@/lib/adsFeed";

const n = (v: number) => (v ? v.toLocaleString("uk-UA").replace(/ /g, " ") : "—");
const per = (spend: number, k: number) => (spend > 0 && k > 0 ? fmtMoney(spend / k) : "—");
const payback = (m: FbMetrics) => (m.spend > 0 && m.revenue > 0 ? `${(m.revenue / m.spend).toFixed(1).replace(".", ",")}×` : "—");
const gapOf = (m: FbMetrics) => m.fbLeads - m.crmLeads;

const HEAD: [string, string][] = [
  ["Витрачено", "Витрати з рекламного кабінету (у кешфлоу — ті самі суми)"],
  ["Ліди FB", "Ліди за підрахунком Facebook"],
  ["Ліди CRM", "Ліди в CRM, зведені з цією кампанією / оголошенням"],
  ["Розрив", "Ліди FB − ліди CRM: скільки лідів Facebook нема в CRM (або не зведено)"],
  ["Цільові", "Ліди CRM, що дійшли до «Цільовий лід» або далі (Новий, Кваліфікація, НДЗ і «Програш · не ЦА» — не цільові)"],
  ["Не оброблені", "Стоять на «Новий лід» / «Кваліфікація» понад 24 год (програші не рахуються)"],
  ["Ціна ліда", "Витрачено ÷ ліди CRM (сірим — ÷ ліди FB, коли лідів CRM тут не зведено)"],
  ["Ціна цільового", "Витрачено ÷ цільові"],
  ["Інвойси", "Ліди, що дійшли до «Інвойс» або далі"],
  ["Продажі", "Виграні з цих лідів"],
  ["Ціна продажу", "Витрачено ÷ продажі"],
  ["Окупність", "Виручка (сума виграних) ÷ витрачено"],
];
const GRID = "grid grid-cols-[minmax(220px,2fr)_repeat(12,minmax(74px,1fr))] items-center gap-x-2";

function Cells({ m, crmKnown = true, strong }: { m: FbMetrics; crmKnown?: boolean; strong?: boolean }) {
  const gap = gapOf(m);
  const cpl = m.crmLeads > 0 && crmKnown ? per(m.spend, m.crmLeads) : per(m.spend, m.fbLeads);
  const cplByFb = !(m.crmLeads > 0 && crmKnown) && m.fbLeads > 0;
  const c = `text-right text-sm tabular-nums ${strong ? "font-semibold" : ""}`;
  return (
    <>
      <span className={`${c} text-[#f472b6]`}>{m.spend > 0 ? fmtMoney(m.spend) : "—"}</span>
      <span className={`${c} text-[var(--text-muted)]`}>{n(m.fbLeads)}</span>
      <span className={`${c} text-[var(--text)]`}>{crmKnown ? n(m.crmLeads) : "—"}</span>
      <span className={c} style={{ color: !crmKnown || gap === 0 ? "var(--text-dim)" : gap > 0 ? "#f87171" : "#94a3b8" }}
        title={gap > 0 ? `${gap} лід(ів) Facebook немає в CRM або не зведено` : gap < 0 ? `у CRM на ${-gap} більше, ніж за Facebook` : undefined}>
        {!crmKnown ? "—" : gap > 0 ? `−${gap}` : gap < 0 ? `+${-gap}` : "0"}
      </span>
      <span className={`${c} text-[var(--text)]`}>{crmKnown ? n(m.targeted) : "—"}</span>
      <span className={c} style={{ color: crmKnown && m.unprocessed > 0 ? "#fb923c" : "var(--text-dim)" }}>{crmKnown ? n(m.unprocessed) : "—"}</span>
      <span className={c} style={{ color: cplByFb ? "var(--text-dim)" : "var(--accent)" }} title={cplByFb ? "за лідами Facebook" : undefined}>{cpl}</span>
      <span className={`${c} text-[var(--accent)]`}>{crmKnown ? per(m.spend, m.targeted) : "—"}</span>
      <span className={`${c} text-[#eab308]`}>{crmKnown ? n(m.invoices) : "—"}</span>
      <span className={`${c} text-[#4ade80]`}>{crmKnown ? n(m.won) : "—"}</span>
      <span className={`${c} text-[var(--text-muted)]`}>{crmKnown ? per(m.spend, m.won) : "—"}</span>
      <span className={c} style={{ color: m.revenue >= m.spend && m.revenue > 0 ? "#4ade80" : m.revenue > 0 ? "#fbbf24" : "var(--text-dim)" }}
        title={m.revenue > 0 ? `виручка ${fmtMoney(m.revenue)}` : undefined}>{payback(m)}</span>
    </>
  );
}

export function FbTargetKpis({ r, color }: { r: FbReport; color: string }) {
  const t = r.total;
  const gap = gapOf(t);
  const tiles: [string, string, string, string?][] = [
    ["Витрачено", fmtMoney(t.spend), color, "з рекламного кабінету"],
    ["Ліди FB / CRM", `${n(t.fbLeads)} / ${n(t.crmLeads)}`, "#38bdf8", gap > 0 ? `розрив ${gap}: немає в CRM` : gap < 0 ? `у CRM на ${-gap} більше` : "без розриву"],
    ["Цільові", n(t.targeted), "#a78bfa", `ціна цільового ${per(t.spend, t.targeted)}${t.unprocessed ? ` · не оброблено ${t.unprocessed}` : ""}`],
    ["Ціна ліда", per(t.spend, t.crmLeads || t.fbLeads), "#C98C0A", t.crmLeads ? "÷ ліди CRM" : "÷ ліди FB"],
    ["Інвойси · продажі", `${n(t.invoices)} · ${n(t.won)}`, "#22c55e", `ціна продажу ${per(t.spend, t.won)}`],
    ["Окупність", payback(t), "#22c55e", t.revenue ? `виручка ${fmtMoney(t.revenue)}` : "виручки ще немає"],
  ];
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5">
      {tiles.map(([l, v, c, sub]) => (
        <div key={l} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
          <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[var(--text-muted)]"><span className="w-1.5 h-1.5 rounded-full" style={{ background: c }} />{l}</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-[var(--text)]">{v}</div>
          {sub && <div className="mt-0.5 text-[11px] text-[var(--text-dim)] truncate">{sub}</div>}
        </div>
      ))}
    </div>
  );
}

export function FbTargetTable({ r }: { r: FbReport }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [all, setAll] = useState(false);
  const camps = r.campaigns.filter((c) => c.key);
  const active = camps.filter((c) => c.spend > 0 || c.crmLeads > 0 || c.fbLeads > 0);
  const list = all ? camps : active;
  const none = r.campaigns.find((c) => !c.key);
  const adsOf = (key: string) => r.ads.filter((a) => a.campaignKey === key);
  const toggle = (k: string) => setOpen((s) => { const x = new Set(s); if (x.has(k)) x.delete(k); else x.add(k); return x; });
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
      <div className="overflow-x-auto">
        <div className="min-w-[1200px]">
          <div className={`${GRID} px-4 py-2.5 text-[10px] uppercase tracking-wider text-[var(--text-dim)] border-b border-[var(--border)]`}>
            <span>Кампанія → оголошення</span>
            {HEAD.map(([h, tip]) => <span key={h} className="text-right" title={tip}>{h}</span>)}
          </div>
          {!list.length && <div className="py-10 text-center text-sm text-[var(--text-muted)]">За період немає ні витрат, ні лідів Facebook</div>}
          {list.map((c: FbLine) => {
            const ads = adsOf(c.key);
            const isOpen = open.has(c.key);
            return (
              <Fragment key={c.key}>
                <div onClick={() => ads.length && toggle(c.key)} className={`${GRID} px-4 py-2.5 border-b border-white/[0.04] ${ads.length ? "cursor-pointer hover:bg-white/[0.025]" : ""} transition-colors`}>
                  <span className="min-w-0 flex items-center gap-1.5">
                    <ChevronRight size={14} className={`shrink-0 text-[var(--text-dim)] transition-transform ${isOpen ? "rotate-90" : ""} ${ads.length ? "" : "opacity-0"}`} />
                    <span className="min-w-0 truncate text-sm font-medium text-[var(--text)]" title={c.name}>{c.name}</span>
                    {ads.length > 1 && <span className="shrink-0 text-[10px] text-[var(--text-dim)]">{ads.length} огол.</span>}
                  </span>
                  <Cells m={c} crmKnown={c.crmKnown} />
                </div>
                {isOpen && ads.map((a) => (
                  <div key={a.key} className={`${GRID} pl-10 pr-4 py-2 border-b border-white/[0.03] bg-white/[0.015]`}>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] text-[var(--text)]" title={a.name}>{a.name}</span>
                      {a.sub && <span className="block truncate text-[10px] text-[var(--text-dim)]">{a.sub.split(" · ").slice(1).join(" · ") || "—"}</span>}
                    </span>
                    <Cells m={a} crmKnown={a.crmKnown} />
                  </div>
                ))}
              </Fragment>
            );
          })}
          {none && none.crmLeads > 0 && (
            <div className={`${GRID} px-4 py-2.5 border-b border-white/[0.04] text-[var(--text-dim)]`} title="Ліди «Таргет» у CRM, яких не вдалося звести з кампанією (немає campaign_id / ad_id і назва не збігається)">
              <span className="pl-5 text-sm italic">Ліди CRM без кампанії</span>
              <Cells m={none} />
            </div>
          )}
          <div className={`${GRID} px-4 py-2.5 border-t border-white/[0.08] bg-white/[0.02]`}>
            <span className="pl-5 text-sm font-semibold text-[var(--text)]">Разом</span>
            <Cells m={r.total} strong />
          </div>
        </div>
      </div>
      {camps.length > active.length && (
        <button onClick={() => setAll((v) => !v)} className="w-full py-2 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] border-t border-white/[0.05] cursor-pointer">
          {all ? "лише з витратами або лідами" : `показати всі кампанії (${camps.length})`}
        </button>
      )}
    </div>
  );
}
