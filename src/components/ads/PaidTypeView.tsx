"use client";

// «Платний трафік» → one type (Таргет / Автопрозвон / Контекст): tab «Продажі» (funnel, prices, campaigns → ads)
// and tab «Окупність» (money from the clients this traffic brought: received, net, after the ads).
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Plus, RefreshCw, Upload } from "lucide-react";
import { useAccess } from "@/lib/useAccess";
import { toast, toastError } from "@/components/ui/toast";
import PeriodPicker, { type PeriodValue } from "@/components/finance/PeriodPicker";
import { afterAds, type PaidLine, type PaidReport, planAfterAds } from "@/lib/paidTraffic";
import { PAID_KEY, datesOf, thisMonth, usePaidReport } from "@/components/ads/paidData";
import { Alerts, Funnel, LineTable, MonthsChart, Tile, card, money, num, pctOf, price, roiLabel, type Col } from "@/components/ads/PaidParts";
import { CampaignModal } from "@/components/ads/AdModals";
import { useAdsOverview, type AdCampaignRow } from "@/components/ads/adsData";
import type { ExportState } from "@/lib/adsExport";

type Tab = "sales" | "payback";

export default function PaidTypeView({ typeName }: { typeName: string }) {
  const [period, setPeriod] = useState<PeriodValue>(thisMonth);
  const [tab, setTab] = useState<Tab>("sales");
  const [campaign, setCampaign] = useState<{ item: AdCampaignRow | null } | null>(null);
  const { from, to } = datesOf(period);
  const q = usePaidReport(typeName, from, to);
  const r = q.data;
  const ov = useAdsOverview(from, to); // settings + campaigns for the campaign modal
  const canCampaigns = !!r && !r.isFb && r.type.mode !== "spend";

  return (
    <div className="p-3 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-9 h-9 rounded-xl flex items-center justify-center border" style={{ color: r?.type.color ?? "var(--accent)", background: `${r?.type.color ?? "#C98C0A"}1f`, borderColor: `${r?.type.color ?? "#C98C0A"}40` }}>
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: r?.type.color ?? "var(--accent)" }} />
        </span>
        <div className="mr-auto ml-1 min-w-0">
          <div className="text-[11px] text-[var(--text-dim)]"><Link href="/ads" className="hover:text-[var(--text)]">Трафік</Link></div>
          <h1 className="text-lg font-semibold text-[var(--text)] leading-tight">{r?.type.name ?? decodeURIComponent(typeName)}</h1>
        </div>
        <PeriodPicker value={period} onChange={setPeriod} startDay={1} align="right" />
        {canCampaigns && (
          <button onClick={() => setCampaign({ item: null })} className="h-[38px] flex items-center gap-1.5 px-3.5 rounded-xl text-sm font-semibold text-black cursor-pointer hover:brightness-110" style={{ background: "var(--accent)" }}>
            <Plus size={15} /> Кампанія
          </button>
        )}
      </div>

      <div className="flex items-center gap-1 p-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] w-fit">
        {([["sales", "Продажі"], ["payback", "Окупність"]] as [Tab, string][]).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`px-4 h-9 rounded-lg text-sm cursor-pointer transition-colors ${tab === k ? "bg-[var(--accent)] text-black font-semibold" : "text-[var(--text-muted)] hover:text-[var(--text)]"}`}>{l}</button>
        ))}
      </div>

      {r?.isFb && <FbBar r={r} />}

      {!r ? (
        <div className="py-16 text-center text-sm text-[var(--text-muted)]">{q.isError ? (q.error as Error).message || "Не вдалося завантажити" : "Завантаження…"}</div>
      ) : tab === "sales" ? (
        <Sales r={r} onCampaign={canCampaigns ? (c) => {
          const item = ov.data?.campaigns.find((x) => x.id === c.key);
          if (item) setCampaign({ item });
        } : undefined} />
      ) : (
        <Payback r={r} />
      )}

      {ov.data && campaign && <CampaignModal settings={ov.data.settings} item={campaign.item} type={r?.type.name ?? ""} onClose={() => setCampaign(null)} />}
    </div>
  );
}

// ───────── Продажі ─────────
function Sales({ r, onCampaign }: { r: PaidReport; onCampaign?: (c: PaidLine) => void }) {
  const t = r.total;
  const cols: Col[] = [
    { h: "Витрачено", cell: (m) => <span className="text-[#f472b6]">{m.spend > 0 ? money(m.spend) : "—"}</span> },
    ...(r.isFb ? [{ h: "Ліди FB", tip: "Ліди за Facebook", cell: (m: PaidLine) => <span className="text-[var(--text-muted)]">{num(m.fbLeads)}</span> }] : []),
    { h: "Ліди CRM", cell: (m) => <span className="text-[var(--text)]">{num(m.leads)}</span> },
    { h: "Ціна ліда", cell: (m) => <span className="text-[var(--accent)]">{price(m.spend, m.leads)}</span> },
    { h: "Цільові", tip: "Дійшли до «Цільовий лід» або далі", cell: (m) => <span className="text-[var(--text)]">{num(m.targeted)}</span> },
    { h: "Ціна цільового", cell: (m) => <span className="text-[#a78bfa]">{price(m.spend, m.targeted)}</span> },
    { h: "Не оброблені", tip: "На «Новий» / «Кваліфікація» понад 24 год", cell: (m) => <span style={{ color: m.unprocessed ? "#fb923c" : "var(--text-dim)" }}>{num(m.unprocessed)}</span> },
    { h: "Інвойси", cell: (m) => <span className="text-[#eab308]">{num(m.invoices)}</span> },
    { h: "Продажі", cell: (m) => <span className="text-[#4ade80]">{num(m.won)}</span> },
    { h: "Ціна продажу", cell: (m) => <span className="text-[var(--text-muted)]">{price(m.spend, m.won)}</span> },
  ];
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <Tile label="Витрачено" color="#f472b6" value={money(t.spend)} sub={r.isFb ? "з рекламного кабінету" : "з кешфлоу"} />
        <Tile label="Ціна ліда" color="#C98C0A" value={price(t.spend, t.leads)} sub={`${num(t.leads)} лідів у CRM`} />
        <Tile label="Ціна цільового" color="#a78bfa" value={price(t.spend, t.targeted)} sub={`${num(t.targeted)} цільових · ${pctOf(t.targeted, t.leads)} лідів`} />
        <Tile label="Ціна продажу" color="#22c55e" value={price(t.spend, t.won)} sub={t.won ? `${t.won} продаж(ів) · ${pctOf(t.won, t.leads)} лідів` : "продажів ще немає"} />
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-2.5 items-start">
        <Funnel m={t} isFb={r.isFb} />
        <Alerts items={r.alerts} />
      </div>
      <LineTable rows={r.campaigns} cols={cols} total={{ key: "total", name: "Разом", ...t }}
        first={r.isFb ? "Кампанія → оголошення" : "Кампанія"}
        childrenOf={r.isFb ? (c) => r.ads.filter((a) => a.parent === c.key) : undefined}
        onRow={onCampaign} empty={`За період немає ні витрат, ні лідів «${r.type.name}»`} />
      <MonthsChart months={r.months} mode="sales" />
    </div>
  );
}

// ───────── Окупність ─────────
function Payback({ r }: { r: PaidReport }) {
  const t = r.total;
  const after = afterAds(t);
  const planAfter = planAfterAds(t);
  const planRoi = (m: typeof t) => (m.spend > 0 ? `${planAfterAds(m) >= 0 ? "+" : ""}${Math.round((planAfterAds(m) / m.spend) * 100)}%` : "—");
  const left = r.clients.reduce((s, c) => s + c.left, 0);
  const unpaid = r.clients.filter((c) => !c.paid).length;
  const cols: Col[] = [
    { h: "Витрачено", cell: (m) => <span className="text-[#f472b6]">{m.spend > 0 ? money(m.spend) : "—"}</span> },
    { h: "Продажі", cell: (m) => <span className="text-[var(--text)]">{num(m.won)}</span> },
    { h: "Договори", tip: "Сума договорів (поле «Сума» виграних лідів)", cell: (m) => <span className="text-[var(--text-muted)]">{m.contract ? money(m.contract) : "—"}</span> },
    { h: "Отримано", tip: "Оплати клієнтів у фінансах («брудні»)", cell: (m) => <span className="text-[var(--text)]">{m.received ? money(m.received) : "—"}</span> },
    { h: "Чистими", tip: "Отримано − підрядники − витрати на проєкт − податок 6%", cell: (m) => <span className="text-[#4ade80]">{m.net ? money(m.net) : "—"}</span> },
    { h: "Після реклами", tip: "Чистими − витрачено на рекламу", cell: (m) => { const a = afterAds(m); return <span style={{ color: a > 0 ? "#4ade80" : a < 0 ? "#f87171" : "var(--text-dim)" }}>{m.spend || m.net ? money(a) : "—"}</span>; } },
    { h: "ROI", tip: "(Чистими − реклама) ÷ реклама", cell: (m) => <span className="text-[var(--text-muted)]">{roiLabel(m)}</span> },
    { h: "План після реклами", tip: "Коли доплатять усі договори: чистими за планом − реклама", cell: (m) => { const a = planAfterAds(m); return <span style={{ color: a > 0 ? "#38bdf8" : a < 0 ? "#f87171" : "var(--text-dim)" }}>{m.spend || m.planNet ? money(a) : "—"}</span>; } },
  ];
  return (
    <div className="space-y-3">
      {/* the money chain, twice: what really came in, and what comes in once every sold contract is paid */}
      <div className={`${card} p-4 space-y-3`}>
        <Chain title="Фактично" hint="гроші, що вже прийшли у фінанси" color="#4ade80">
          <Step label="Отримано від клієнтів" sub="«брудні»" v={t.received} />
          <Op>−</Op>
          <Step label="Підрядники, витрати, податок" v={t.costs} muted />
          <Op>=</Op>
          <Step label="Чистий прибуток з клієнтів" v={t.net} color="#4ade80" />
          <Op>−</Op>
          <Step label="Реклама" v={t.spend} color="#f472b6" />
          <Op>=</Op>
          <Step label="Заробили чистими" sub={`ROI ${roiLabel(t)}`} v={after} color={after >= 0 ? "#4ade80" : "#f87171"} big />
        </Chain>
        <Chain title="Плановано" hint="коли клієнти доплатять усі договори" color="#38bdf8">
          <Step label="Отримаємо від клієнтів" sub="сума договорів" v={t.planGross} />
          <Op>−</Op>
          <Step label="Підрядники, витрати, податок" sub="+ 6% з недоплаченого" v={t.planGross - t.planNet} muted />
          <Op>=</Op>
          <Step label="Чистий прибуток з клієнтів" v={t.planNet} color="#38bdf8" />
          <Op>−</Op>
          <Step label="Реклама" v={t.spend} color="#f472b6" />
          <Op>=</Op>
          <Step label="Заробимо чистими" sub={`ROI ${planRoi(t)}`} v={planAfter} color={planAfter >= 0 ? "#38bdf8" : "#f87171"} big />
        </Chain>
        <p className="text-[11px] text-[var(--text-dim)]">
          Клієнти — продажі з лідів «{r.type.name}», створених у періоді. Гроші — з фінансів: оплати ліда і угод «Операційки» з ним (передача або той самий телефон).
          {left > 0 && <> Ще мають доплатити за договорами: <b className="text-[var(--text)]">{money(left)}</b>.</>}
          {unpaid > 0 && <> <span className="text-[#fbbf24]">{unpaid} продаж(ів) без оплат у фінансах — у «Фактично» їх немає, у «Плановано» вони є за сумою договору.</span></>}
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <Tile label="Клієнтів" color="#22c55e" value={num(t.won)} sub={`з ${num(t.leads)} лідів · ${pctOf(t.won, t.leads)}`} />
        <Tile label="Договорів на" color="#38bdf8" value={money(t.contract)} sub={t.won ? `середній чек ${money(t.contract / t.won)}` : "—"} />
        <Tile label="Чистими з клієнта" color="#4ade80" value={t.won ? money(t.net / t.won) : "—"} sub="в середньому" />
        <Tile label="Реклама на клієнта" color="#f472b6" value={price(t.spend, t.won)} sub="ціна продажу" />
      </div>

      <Clients r={r} />

      <LineTable rows={r.campaigns} cols={cols} total={{ key: "total", name: "Разом", ...t }}
        first={r.isFb ? "Кампанія → оголошення" : "Кампанія"}
        childrenOf={r.isFb ? (c) => r.ads.filter((a) => a.parent === c.key) : undefined}
        empty={`За період немає ні витрат, ні продажів «${r.type.name}»`} />
      <MonthsChart months={r.months} mode="payback" />
    </div>
  );
}

function Chain({ title, hint, color, children }: { title: string; hint: string; color: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="flex items-baseline gap-2 mb-1.5">
        <span className="text-xs font-semibold uppercase tracking-wider" style={{ color }}>{title}</span>
        <span className="text-[11px] text-[var(--text-dim)]">{hint}</span>
      </div>
      <div className="flex flex-wrap items-stretch gap-2">{children}</div>
    </div>
  );
}

const Op = ({ children }: { children: React.ReactNode }) => <span className="self-center px-0.5 text-lg text-[var(--text-dim)]">{children}</span>;
function Step({ label, sub, v, color, muted, big }: { label: string; sub?: string; v: number; color?: string; muted?: boolean; big?: boolean }) {
  return (
    <div className={`flex-1 min-w-[130px] rounded-xl px-3 py-2.5 ${big ? "bg-white/[0.05] border border-white/[0.08]" : "bg-white/[0.02]"}`}>
      <div className="text-[11px] text-[var(--text-muted)] leading-tight">{label}</div>
      <div className={`mt-1 font-bold tabular-nums ${big ? "text-2xl" : "text-lg"}`} style={{ color: color ?? (muted ? "var(--text-muted)" : "var(--text)") }}>{money(v)}</div>
      {sub && <div className="text-[11px] text-[var(--text-dim)]">{sub}</div>}
    </div>
  );
}

function Clients({ r }: { r: PaidReport }) {
  const [all, setAll] = useState(false);
  const list = all ? r.clients : r.clients.slice(0, 10);
  const grid = "grid grid-cols-[minmax(200px,1.6fr)_minmax(160px,1.4fr)_84px_repeat(6,minmax(92px,1fr))] items-center gap-x-2";
  return (
    <div className={`${card} overflow-hidden`}>
      <div className="px-4 pt-3 pb-2 flex items-center gap-2">
        <h3 className="text-sm font-semibold text-[var(--text)] mr-auto">Клієнти · {r.clients.length}</h3>
        <span className="text-[11px] text-[var(--text-dim)]">чистими = отримано − підрядники − витрати − податок</span>
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[1100px]">
          <div className={`${grid} px-4 py-2 text-[10px] uppercase tracking-wider text-[var(--text-dim)] border-y border-[var(--border)]`}>
            <span>Клієнт</span><span>Кампанія</span><span className="text-right">Продаж</span>
            <span className="text-right">Договір</span><span className="text-right">Отримано</span><span className="text-right">Витрати й податок</span><span className="text-right">Чистими</span><span className="text-right">Ще доплатить</span><span className="text-right">Чистими за планом</span>
          </div>
          {!list.length && <div className="py-10 text-center text-sm text-[var(--text-muted)]">За період продажів немає</div>}
          {list.map((c) => (
            <Link key={c.id} href={`/leads/${c.number}`} className={`${grid} px-4 py-2.5 border-b border-white/[0.04] hover:bg-white/[0.025] transition-colors ${c.paid ? "" : "opacity-60"}`}>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-[var(--text)]">{c.name}</span>
                <span className="block text-[10px] text-[var(--text-dim)]">#{c.number}{c.deals.length ? ` · угода #${c.deals.join(", #")}` : ""}{c.paid ? "" : " · оплат у фінансах немає"}</span>
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[13px] text-[var(--text-muted)]" title={c.campaign ?? ""}>{c.campaign ?? "—"}</span>
                {c.ad && <span className="block truncate text-[10px] text-[var(--text-dim)]">{c.ad}</span>}
              </span>
              <span className="text-right text-[12px] tabular-nums text-[var(--text-muted)]">{c.wonDay ? `${c.wonDay.slice(8, 10)}.${c.wonDay.slice(5, 7)}.${c.wonDay.slice(2, 4)}` : "—"}</span>
              <span className="text-right text-sm tabular-nums text-[var(--text-muted)]">{c.contract ? money(c.contract) : "—"}</span>
              <span className="text-right text-sm tabular-nums text-[var(--text)]">{c.received ? money(c.received) : "—"}</span>
              <span className="text-right text-sm tabular-nums text-[var(--text-muted)]">{c.costs ? money(c.costs) : "—"}</span>
              <span className="text-right text-sm font-semibold tabular-nums" style={{ color: c.net > 0 ? "#4ade80" : c.net < 0 ? "#f87171" : "var(--text-dim)" }}>{c.received ? money(c.net) : "—"}</span>
              <span className="text-right text-sm tabular-nums text-[#fbbf24]">{c.left ? money(c.left) : "—"}</span>
              <span className="text-right text-sm tabular-nums text-[#38bdf8]">{c.planNet ? money(c.planNet) : "—"}</span>
            </Link>
          ))}
        </div>
      </div>
      {r.clients.length > 10 && (
        <button onClick={() => setAll((v) => !v)} className="w-full py-2 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] border-t border-white/[0.05] cursor-pointer">
          {all ? "згорнути" : `показати всіх (${r.clients.length})`}
        </button>
      )}
    </div>
  );
}

// ───────── Facebook data line (Таргет) ─────────
function FbBar({ r }: { r: PaidReport }) {
  const { access } = useAccess();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<"sync" | "export" | null>(null);
  const ex = useQuery({
    queryKey: ["ads-facebook-export"],
    queryFn: async (): Promise<{ configured: boolean; state: ExportState | null }> => (await fetch("/api/ads/facebook/export")).json(),
  });
  const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
  async function run(kind: "sync" | "export") {
    setBusy(kind);
    try {
      const res = await fetch(kind === "sync" ? "/api/ads/facebook/sync" : "/api/ads/facebook/export", { method: "POST" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error ?? "Не вдалося");
      toast({ kind: "success", title: kind === "sync" ? "Facebook оновлено" : "Вивантажено в «CRM → Facebook»", text: kind === "sync" ? `${j.saved} рядків · ліди FB прив'язано ${j.fbLeads?.matched ?? 0} з ${j.fbLeads?.read ?? 0}` : `Нових подій: ${j.appended ?? 0}` });
    } catch (e) {
      toastError(e instanceof Error ? e.message : "Помилка");
    } finally {
      setBusy(null);
      qc.invalidateQueries({ queryKey: [PAID_KEY] });
      qc.invalidateQueries({ queryKey: ["ads-facebook-export"] });
    }
  }
  const owner = !!access?.owner;
  const btn = "h-[28px] flex items-center gap-1.5 px-2.5 rounded-lg border border-[var(--border)] bg-white/[0.03] text-[11px] text-[var(--text)] hover:border-white/20 cursor-pointer disabled:opacity-60";
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-[11px] text-[var(--text-muted)]">
      <span className="flex items-center gap-2">
        <span className="w-1.5 h-1.5 rounded-full bg-[#3b82f6]" />
        Дані Facebook до <b className="text-[var(--text)]">{r.feed?.lastDay ? `${r.feed.lastDay.slice(8, 10)}.${r.feed.lastDay.slice(5, 7)}` : "—"}</b> · оновлено {when(r.feed?.at)}
      </span>
      {owner && <button onClick={() => run("sync")} disabled={!!busy} className={btn}><RefreshCw size={11} className={busy === "sync" ? "animate-spin" : ""} /> Оновити</button>}
      {r.feed?.sheetUrl && <a href={r.feed.sheetUrl} target="_blank" rel="noreferrer" className={btn}>Таблиця <ExternalLink size={11} /></a>}
      {ex.data?.configured && (
        <span className="flex items-center gap-2 sm:ml-auto">
          <Upload size={11} className="text-[var(--text-dim)]" />
          CRM → Facebook: {ex.data.state ? <>{ex.data.state.total} подій · {when(ex.data.state.at)}</> : "ще не вивантажувалось"}
          {owner && <button onClick={() => run("export")} disabled={!!busy} className={btn}><RefreshCw size={11} className={busy === "export" ? "animate-spin" : ""} /> Вивантажити</button>}
        </span>
      )}
    </div>
  );
}
