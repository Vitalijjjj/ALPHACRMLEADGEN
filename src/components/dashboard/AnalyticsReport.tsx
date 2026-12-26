"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CircleDollarSign, Download, FileText, Filter, Timer } from "lucide-react";
import { Card } from "@/components/finance/PnlHomeTab";
import PeriodPicker, { type PeriodValue } from "@/components/finance/PeriodPicker";
import DashHeader from "@/components/dashboard/DashHeader";
import { fmtMoney } from "@/lib/finance";
import { conversions, ratio, SOURCE_GROUPS, STEP_LABEL, STEPS, type FunnelRow, type KpStats, type Money, type SpeedRow } from "@/lib/analytics";

interface Data { from: string; to: string; funnel: FunnelRow[]; money: Money | null; kp: KpStats; speed: SpeedRow[]; managers: { id: string; name: string }[] }

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const MONTHS = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];
const monthLabel = (m: string) => (m === "Разом" ? "Разом" : `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`);
const pct = (v: number | null) => (v === null ? "—" : `${v > 0 && v < 0.1 ? (v * 100).toFixed(1).replace(".", ",") : Math.round(v * 100)}%`);
const uah = (v: number | null) => (v === null ? "—" : fmtMoney(v));
const mins = (v: number | null) => (v === null ? "—" : v < 60 ? `${Math.round(v)} хв` : v < 1440 ? `${(v / 60).toFixed(1).replace(".", ",")} год` : `${(v / 1440).toFixed(1).replace(".", ",")} дн`);
const SLIDE: Record<string, string> = { cover: "Обкладинка", idea: "Ідея", structure: "Структура", blocks: "Блоки", cases: "Кейси", leads: "Заявки", why: "Чому ми", reviews: "Відгуки", timeline: "Терміни", price: "Ціна", payment: "Оплата", later: "Далі", start: "Старт" };

function rangeOf(v: PeriodValue, today: string) {
  if (v.mode === "all") return { from: "2020-01-01", to: today };
  if (v.mode === "range") return { from: v.from, to: v.to };
  const [y, m] = v.p.split("-").map(Number);
  const last = ymd(new Date(y, m, 0));
  return { from: `${v.p}-01`, to: last < today ? last : today };
}

const sel = "h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-[var(--text)] focus:outline-none focus:border-[var(--accent)]";

export default function AnalyticsReport() {
  const today = ymd(new Date());
  const [period, setPeriod] = useState<PeriodValue>(() => ({ mode: "period", p: today.slice(0, 7) }));
  const [source, setSource] = useState("");
  const [manager, setManager] = useState("");
  const { from, to } = rangeOf(period, today);
  const qs = useMemo(() => new URLSearchParams({ from, to, ...(source ? { source } : {}), ...(manager ? { manager } : {}) }).toString(), [from, to, source, manager]);
  const { data, isLoading, error } = useQuery<Data>({
    queryKey: ["analytics", qs],
    queryFn: async () => { const r = await fetch(`/api/dashboard/analytics?${qs}`); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`); return r.json(); },
    staleTime: 30_000,
  });

  const right = (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="Джерело" className={sel} value={source} onChange={(e) => setSource(e.target.value)}>
        <option value="">Усі джерела</option>
        {SOURCE_GROUPS.map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
      <select aria-label="Менеджер" className={sel} value={manager} onChange={(e) => setManager(e.target.value)}>
        <option value="">Усі менеджери</option>
        {(data?.managers ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
      <PeriodPicker value={period} onChange={setPeriod} startDay={1} align="right" />
      <a href={`/api/dashboard/analytics?${qs}&format=csv`} className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 text-xs text-[var(--text-muted)] hover:text-[var(--text)] hover:border-[var(--accent)] transition-colors duration-150">
        <Download size={13} /> CSV
      </a>
    </div>
  );

  return (
    <div className="space-y-4 p-4 md:p-6">
      <DashHeader tab="analytics" right={right} />
      {error && <p className="text-sm text-red-400">{String((error as Error).message)}</p>}
      {isLoading && <p className="text-sm text-[var(--text-muted)]">Рахую…</p>}
      {data && <>
        <Card icon={Filter} color="#38bdf8" title="Воронка за джерелом і місяцем (ліди, що прийшли в періоді)"><FunnelTable rows={data.funnel} /></Card>
        <div className="grid gap-4 lg:grid-cols-2">
          {data.money ? <MoneyCard m={data.money} /> : <Card icon={CircleDollarSign} color="#22c55e" title="Гроші"><p className="text-xs text-[var(--text-muted)]">Потрібен доступ до фінансів.</p></Card>}
          <KpCard k={data.kp} />
        </div>
        <Card icon={Timer} color="#f59e0b" title="Швидкість реакції: лід → перший дзвінок / повідомлення з CRM"><SpeedTable rows={data.speed} /></Card>
      </>}
    </div>
  );
}

function FunnelTable({ rows }: { rows: FunnelRow[] }) {
  if (!rows.length) return <p className="text-xs text-[var(--text-muted)]">За період лідів немає.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs tabular-nums">
        <thead><tr className="text-[var(--text-muted)] text-left">
          <th className="py-1.5 pr-3 font-medium">Місяць / джерело</th>
          {STEPS.map((s) => <th key={s} className="py-1.5 px-2 font-medium text-right">{STEP_LABEL[s]}</th>)}
          <th className="py-1.5 pl-2 font-medium text-right">Ліди → оплата</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => {
            const all = r.src === "Усі", conv = conversions(r.c);
            return (
              <tr key={`${r.month}|${r.src}`} className={all ? "border-t border-[var(--border)] font-semibold text-[var(--text)]" : "text-[var(--text-muted)]"}>
                <td className="py-1.5 pr-3 whitespace-nowrap">{all ? monthLabel(r.month) : <span className="pl-4">{r.src}</span>}</td>
                {STEPS.map((s, i) => (
                  <td key={s} className="py-1.5 px-2 text-right whitespace-nowrap">
                    {r.c[s]}{i > 0 && <span className="ml-1 text-[10px] opacity-70">{pct(conv[i - 1].v)}</span>}
                  </td>
                ))}
                <td className="py-1.5 pl-2 text-right">{pct(ratio(r.c.paid, r.c.leads))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-[11px] text-[var(--text-muted)]">Крок рахується, якщо лід колись дійшов до стадії (стрибки через стадії теж). Відсоток — від попереднього кроку. «Оплачено» — перший дохід у кешфлоу, оплачений етап графіка або виграш.</p>
    </div>
  );
}

const Stat = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <div className="rounded-xl border border-[var(--border)] px-3 py-2">
    <div className="text-[11px] text-[var(--text-muted)]">{label}</div>
    <div className="text-base font-semibold text-[var(--text)] tabular-nums">{value}</div>
    {hint && <div className="text-[10px] text-[var(--text-muted)]">{hint}</div>}
  </div>
);

function MoneyCard({ m }: { m: Money }) {
  return (
    <Card icon={CircleDollarSign} color="#22c55e" title="Гроші">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Stat label="Google Ads за період" value={uah(m.spendUah)} />
        <Stat label="Ціна ліда (Контекст)" value={uah(m.ctx.perLead)} hint={`${m.ctx.leads} лідів`} />
        <Stat label="Ціна кваліфікованого" value={uah(m.ctx.perQualified)} hint={`${m.ctx.qualified}`} />
        <Stat label="Ціна продажу" value={uah(m.ctx.perSale)} hint={`${m.ctx.paid}`} />
      </div>
      <h4 className="mt-3 mb-1 text-[11px] text-[var(--text-muted)]">Виручка періоду за джерелом ліда (з кешфлоу, лише читання)</h4>
      {m.revenue.length ? (
        <table className="w-full text-xs tabular-nums"><tbody>
          {m.revenue.map((r) => <tr key={r.src}><td className="py-1 text-[var(--text-muted)]">{r.src}</td><td className="py-1 text-right text-[var(--text)]">{uah(r.uah)}</td><td className="py-1 pl-3 text-right text-[var(--text-muted)]">{r.payments} опл.</td></tr>)}
          <tr className="border-t border-[var(--border)] font-semibold"><td className="py-1">Разом</td><td className="py-1 text-right">{uah(m.revenueTotal)}</td><td /></tr>
        </tbody></table>
      ) : <p className="text-xs text-[var(--text-muted)]">Оплат за період немає.</p>}
    </Card>
  );
}

function KpCard({ k }: { k: KpStats }) {
  return (
    <Card icon={FileText} color="#a78bfa" title="КП">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Stat label="Відкрили" value={`${k.opened} з ${k.published}`} hint={pct(ratio(k.opened, k.published))} />
        <Stat label="Середня глибина" value={pct(k.avgDepth)} hint={`${k.sessions} переглядів`} />
        <Stat label="Дійшли до ціни" value={pct(k.priceShare)} />
        <Stat label="КП → оплата" value={pct(k.kpToPaid)} hint={`${k.paid} оплатили`} />
      </div>
      <h4 className="mt-3 mb-1 text-[11px] text-[var(--text-muted)]">Де найчастіше закривають КП</h4>
      {k.stops.length ? (
        <ul className="text-xs space-y-1">{k.stops.map((s) => <li key={s.key} className="flex justify-between"><span className="text-[var(--text-muted)]">{SLIDE[s.key] ?? s.key}</span><span className="tabular-nums text-[var(--text)]">{s.n}</span></li>)}</ul>
      ) : <p className="text-xs text-[var(--text-muted)]">Переглядів ще немає.</p>}
    </Card>
  );
}

function SpeedTable({ rows }: { rows: SpeedRow[] }) {
  if (!rows.length) return <p className="text-xs text-[var(--text-muted)]">За період лідів немає.</p>;
  const part = (kind: SpeedRow["kind"], title: string) => (
    <>
      <tr><td colSpan={6} className="pt-3 pb-1 text-[11px] uppercase tracking-wider text-[var(--text-muted)]">{title}</td></tr>
      {rows.filter((r) => r.kind === kind).map((r) => (
        <tr key={`${kind}|${r.by}`} className="text-[var(--text)]">
          <td className="py-1 pr-3">{r.by}</td><td className="py-1 px-2 text-right">{r.leads}</td><td className="py-1 px-2 text-right">{r.contacted}</td>
          <td className="py-1 px-2 text-right">{mins(r.medianMin)}</td><td className="py-1 px-2 text-right">{pct(r.in15)}</td><td className="py-1 pl-2 text-right">{pct(r.in60)}</td>
        </tr>
      ))}
    </>
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs tabular-nums">
        <thead><tr className="text-[var(--text-muted)] text-left">
          <th className="py-1.5 pr-3 font-medium">Хто / джерело</th><th className="py-1.5 px-2 font-medium text-right">Ліди</th><th className="py-1.5 px-2 font-medium text-right">Звʼязались</th>
          <th className="py-1.5 px-2 font-medium text-right">Медіана</th><th className="py-1.5 px-2 font-medium text-right">≤ 15 хв</th><th className="py-1.5 pl-2 font-medium text-right">≤ 1 год</th>
        </tr></thead>
        <tbody>{part("manager", "Менеджер (хто звʼязався першим)")}{part("source", "Джерело")}</tbody>
      </table>
    </div>
  );
}
