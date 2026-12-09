"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Layers, Search } from "lucide-react";
import { fmtMoney, periodLabel } from "@/lib/finance";
import { GOOGLE_SPEND_HINT, type CtxMetrics, type CtxReport } from "@/lib/adsContext";
import type { FbMetrics, FbReport as FbData } from "@/lib/adsFeed";
import FbReport, { Banner, Kpi, Table, useFbReport, type Row } from "@/components/ads/FbReport";

const GOOGLE = "#4285F4";
const ALL = "#a78bfa";
type Platform = "fb" | "google" | "all";
const PLATFORMS: [Platform, string][] = [["fb", "Facebook Ads"], ["google", "Google Ads"], ["all", "Усі"]];

const n = (v: number) => (v ? v.toLocaleString("uk-UA").replace(/ /g, " ") : "—");
const per = (spend: number, k: number) => (spend > 0 && k > 0 ? fmtMoney(spend / k) : "—");
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");
const roas = (m: CtxMetrics) => (m.spend > 0 && m.revenue > 0 ? `${(m.revenue / m.spend).toFixed(2).replace(".", ",")}×` : "—");

export function useCtxReport(from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: ["ads-google", from, to],
    queryFn: async (): Promise<CtxReport> => {
      const res = await fetch(`/api/ads/google?from=${from}&to=${to}`);
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
    placeholderData: (prev) => prev,
    enabled,
  });
}

// «Реклама» → efficiency by platform: Facebook Ads (task 04) | Google Ads (cashflow + «Контекст» leads) | both.
export default function AdsReports({ from, to }: { from: string; to: string }) {
  const [p, setP] = useState<Platform>("fb");
  return (
    <div className="space-y-3">
      <div className="flex p-1 gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] w-full sm:w-fit" role="tablist">
        {PLATFORMS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={p === k} onClick={() => setP(k)}
            className={`flex-1 sm:flex-none px-3.5 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer transition-colors ${p === k ? "font-semibold text-[var(--text)] bg-white/[0.08]" : "text-[var(--text-muted)] hover:text-[var(--text)]"}`}>
            {l}
          </button>
        ))}
      </div>
      {p === "fb" ? <FbReport from={from} to={to} /> : p === "google" ? <GoogleReport from={from} to={to} /> : <AllReport from={from} to={to} />}
    </div>
  );
}

const COLS = ["Витрати", "Ліди", "Цільові", "Нецільові", "% цільових", "Продажі", "Виручка", "Ціна ліда", "Ціна цільового", "Ціна продажу", "ROAS"];
const cells = (m: CtxMetrics) => [
  m.spend ? fmtMoney(m.spend) : "—", n(m.leads), n(m.targeted), n(m.notTargeted), pct(m.targeted, m.leads), n(m.won),
  m.revenue ? fmtMoney(m.revenue) : "—", per(m.spend, m.leads), per(m.spend, m.targeted), per(m.spend, m.won), roas(m),
];

function Kpis({ t, color, spendSub, leadsSub }: { t: CtxMetrics; color: string; spendSub: string; leadsSub: string }) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2">
      <Kpi label="Витрати" color={color} value={fmtMoney(t.spend)} sub={spendSub} />
      <Kpi label="Ліди" color="#38bdf8" value={String(t.leads)} sub={leadsSub} />
      <Kpi label="Цільові" color="#a855f7" value={String(t.targeted)} sub={t.leads ? `${pct(t.targeted, t.leads)} лідів` : "усі, крім «не ЦА»"} />
      <Kpi label="Нецільові" color="#f87171" value={String(t.notTargeted)} sub="програш «не ЦА»" />
      <Kpi label="Продажі" color="#22c55e" value={String(t.won)} sub={t.revenue ? fmtMoney(t.revenue) : "виручки немає"} />
      <Kpi label="Ціна ліда" color="#C98C0A" value={per(t.spend, t.leads)} />
      <Kpi label="Ціна цільового" color="#C98C0A" value={per(t.spend, t.targeted)} />
      <Kpi label="Ціна продажу" color="#22c55e" value={per(t.spend, t.won)} sub={`ROAS ${roas(t)}`} />
    </div>
  );
}

function Head({ icon: Icon, color, title, sub }: { icon: typeof Search; color: string; title: string; sub: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ color, background: `${color}1f` }}><Icon size={15} /></span>
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-[var(--text)]">{title}</h2>
        <p className="text-[11px] text-[var(--text-dim)]">{sub}</p>
      </div>
    </div>
  );
}

const Card = ({ children, tabs }: { children: React.ReactNode; tabs?: React.ReactNode }) => (
  <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
    <div className="flex items-center gap-1 p-2 border-b border-[var(--border)]">{tabs}</div>
    {children}
  </div>
);
const Tab = ({ on, onClick, children }: { on: boolean; onClick?: () => void; children: React.ReactNode }) => (
  <button onClick={onClick}
    className={`px-3 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${on ? "font-semibold text-[var(--text)] bg-white/[0.07]" : "text-[var(--text-muted)] hover:text-[var(--text)]"}`}>
    {children}
  </button>
);
const Loading = ({ error }: { error: boolean }) => (
  <div className="py-10 text-center text-sm text-[var(--text-muted)]">{error ? "Не вдалося завантажити" : "Завантаження…"}</div>
);

// a month that has started but has no spend → hint where to enter it
const monthRow = (month: string, m: CtxMetrics, to: string): Row => {
  const noSpend = !m.spend && month <= to.slice(0, 7);
  return { key: month, name: periodLabel(month), dim: !m.spend && !m.leads, sub: noSpend ? GOOGLE_SPEND_HINT : undefined, subTone: noSpend ? "warn" : undefined, vals: cells(m) };
};

function GoogleReport({ from, to }: { from: string; to: string }) {
  const q = useCtxReport(from, to);
  const r = q.data;
  const t = r?.total;
  return (
    <section className="space-y-3">
      <Head icon={Search} color={GOOGLE} title="Google Ads · ефективність"
        sub={`витрати — кешфлоу «Реклама → Google Ads», ліди — джерело ${(r?.sources ?? ["Контекст"]).map((s) => `«${s}»`).join(" / ")}`} />
      {!r || !t ? <Loading error={q.isError} /> : (
        <>
          {!t.spend && <Banner tone="info">За період немає витрат Google Ads у кешфлоу — {GOOGLE_SPEND_HINT}.</Banner>}
          <Kpis t={t} color={GOOGLE} spendSub={t.txCount ? `${t.txCount} операц. у кешфлоу` : "кешфлоу порожній"} leadsSub={r.sources.join(" / ")} />
          <Card tabs={<Tab on>По місяцях</Tab>}>
            <Table head="Місяць" cols={COLS} rows={[...r.months].reverse().map((m) => monthRow(m.month, m, to))} />
          </Card>
          <p className="text-[11px] text-[var(--text-dim)]">
            Витрати — сума операцій «Реклама» з майданчиком «Google Ads» у гривнях за датою операції. Ліди — джерело {r.sources.map((s) => `«${s}»`).join(" або ")}, створені в періоді; цільові — усі, крім програшу «не ЦА»; продажі й виручка — виграні з цих лідів. Розбивки по сторінках / формах сайту немає: ліди не містять, з якої сторінки прийшли.
          </p>
        </>
      )}
    </section>
  );
}

// Facebook part for «Усі»: spend from the sheet, or the cashflow «Facebook Ads» while the sheet is empty for that month
const fbAsCtx = (m: FbMetrics & { cash: number }): CtxMetrics => ({
  spend: m.spend > 0 ? m.spend : m.cash, txCount: 0, leads: m.crmLeads, targeted: m.targeted,
  notTargeted: m.crmLeads - m.targeted, won: m.won, revenue: m.revenue,
});
const sum = (a: CtxMetrics, b: CtxMetrics): CtxMetrics => ({
  spend: a.spend + b.spend, txCount: a.txCount + b.txCount, leads: a.leads + b.leads, targeted: a.targeted + b.targeted,
  notTargeted: a.notTargeted + b.notTargeted, won: a.won + b.won, revenue: a.revenue + b.revenue,
});

function AllReport({ from, to }: { from: string; to: string }) {
  const g = useCtxReport(from, to);
  const f = useFbReport(from, to);
  const [view, setView] = useState<"months" | "platforms">("months");
  const gr = g.data, fr: FbData | undefined = f.data;
  const ready = gr && fr;
  const fbT = ready ? fbAsCtx(fr.total) : null;
  const t = ready ? sum(fbT!, gr.total) : null;
  return (
    <section className="space-y-3">
      <Head icon={Layers} color={ALL} title="Уся реклама · ефективність" sub="Facebook Ads (Таргет) + Google Ads (Контекст)" />
      {!ready || !t ? <Loading error={g.isError || f.isError} /> : (
        <>
          <Kpis t={t} color={ALL} spendSub={`FB ${n(Math.round(fbT!.spend))} · Google ${n(Math.round(gr.total.spend))}`} leadsSub={`FB ${fbT!.leads} · Google ${gr.total.leads}`} />
          <Card tabs={<>
            <Tab on={view === "months"} onClick={() => setView("months")}>По місяцях</Tab>
            <Tab on={view === "platforms"} onClick={() => setView("platforms")}>Майданчики</Tab>
          </>}>
            {view === "months" ? (
              <Table head="Місяць" cols={COLS} rows={[...gr.months].reverse().map((gm) => {
                const fm = fr.months.find((m) => m.month === gm.month);
                const fb = fm ? fbAsCtx(fm) : null;
                const m = fb ? sum(fb, gm) : gm;
                return { key: gm.month, name: periodLabel(gm.month), dim: !m.spend && !m.leads, sub: `FB ${fb?.spend ? fmtMoney(fb.spend) : "—"} · Google ${gm.spend ? fmtMoney(gm.spend) : "—"}`, vals: cells(m) };
              })} />
            ) : (
              <Table head="Майданчик" cols={COLS} rows={[
                { key: "fb", name: "Facebook Ads", sub: fr.total.spend > 0 ? "витрати з таблиці «FB → CRM»" : "витрати з кешфлоу (таблиця порожня)", vals: cells(fbT!) },
                { key: "google", name: "Google Ads", sub: "витрати з кешфлоу", vals: cells(gr.total) },
                { key: "all", name: "Усього", vals: cells(t) },
              ]} />
            )}
          </Card>
          <p className="text-[11px] text-[var(--text-dim)]">
            Facebook: витрати з Google-таблиці, а за місяці, де таблиця порожня, — з кешфлоу «Facebook Ads»; ліди — «Таргет». Google: витрати з кешфлоу «Google Ads»; ліди — «Контекст» / «Сайт». Цільові — усі, крім «не ЦА»; продажі — виграні з лідів періоду.
          </p>
        </>
      )}
    </section>
  );
}
