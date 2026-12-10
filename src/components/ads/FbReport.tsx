"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ExternalLink, Flame, RefreshCw, Scale, Sheet, Upload } from "lucide-react";
import { fmtMoney, periodLabel } from "@/lib/finance";
import { useAccess } from "@/lib/useAccess";
import { toast, toastError } from "@/components/ui/toast";
import type { FbBurn, FbLine, FbMetrics, FbMonth, FbReport as Report } from "@/lib/adsFeed";
import type { ExportEvent, ExportState } from "@/lib/adsExport";

const FB = "#3b82f6";
const n = (v: number) => (v ? v.toLocaleString("uk-UA").replace(/ /g, " ") : "—");
const per = (spend: number, k: number) => (spend > 0 && k > 0 ? fmtMoney(spend / k) : "—");
const roas = (m: FbMetrics) => (m.spend > 0 && m.revenue > 0 ? `${(m.revenue / m.spend).toFixed(2).replace(".", ",")}×` : "—");
const ago = (iso: string) => new Date(iso).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const dm = (k: string) => `${k.slice(8, 10)}.${k.slice(5, 7)}`;

// leads used for «ціна ліда»: CRM leads where they're matched on this level, otherwise the Facebook count
const leadBase = (m: FbMetrics, crmKnown = true) => (crmKnown && m.crmLeads > 0 ? m.crmLeads : m.fbLeads);

export function useFbReport(from: string, to: string) {
  return useQuery({
    queryKey: ["ads-facebook", from, to],
    queryFn: async (): Promise<Report> => {
      const res = await fetch(`/api/ads/facebook?from=${from}&to=${to}`);
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
    placeholderData: (prev) => prev,
  });
}

// «Facebook Ads»: spend / impressions / clicks / FB leads from the Google Sheet, leads / targeted / sales — from the CRM.
export default function FbReport({ from, to }: { from: string; to: string }) {
  const q = useFbReport(from, to);
  const r = q.data;
  const { access } = useAccess();
  const qc = useQueryClient();
  const [syncing, setSyncing] = useState(false);
  const [view, setView] = useState<"months" | "campaigns" | "ads">("campaigns");

  async function sync() {
    setSyncing(true);
    try {
      const res = await fetch("/api/ads/facebook/sync", { method: "POST" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error ?? "Не вдалося оновити");
      toast({ kind: "success", title: "Facebook Ads оновлено", text: `Збережено ${j.saved} рядків за ${j.days} дн.${j.skipped ? ` · пропущено ${j.skipped}` : ""}${j.fbLeads ? ` · ліди FB: прив'язано ${j.fbLeads.matched} з ${j.fbLeads.read}` : ""}` });
    } catch (e) {
      toastError(e instanceof Error ? e.message : "Помилка");
    } finally {
      setSyncing(false);
      qc.invalidateQueries({ queryKey: ["ads-facebook"] });
    }
  }

  const t = r?.total;
  const diff = t ? t.spend - t.cash : 0;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ color: FB, background: `${FB}1f` }}><Sheet size={15} /></span>
        <div className="min-w-0 mr-auto">
          <h2 className="text-sm font-semibold text-[var(--text)]">Facebook Ads · ефективність</h2>
          <p className="text-[11px] text-[var(--text-dim)]">
            {r?.state ? <>імпорт {ago(r.state.at)}{r.lastDay ? ` · дані до ${dm(r.lastDay)}` : ""}</> : "витрати з Google-таблиці «FB → CRM», ліди й продажі — з CRM"}
          </p>
        </div>
        {r?.sheetUrl && (
          <a href={r.sheetUrl} target="_blank" rel="noreferrer" className="h-[34px] flex items-center gap-1.5 px-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs text-[var(--text-muted)] hover:text-[var(--text)] transition-colors">
            Таблиця <ExternalLink size={12} />
          </a>
        )}
        {access?.owner && r?.configured && (
          <button onClick={sync} disabled={syncing}
            className="h-[34px] flex items-center gap-1.5 px-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs text-[var(--text)] hover:border-white/20 cursor-pointer disabled:opacity-60 transition-colors">
            <RefreshCw size={12} className={syncing ? "animate-spin" : ""} /> Оновити
          </button>
        )}
      </div>

      {r && !r.configured && <Banner>Таблицю не підключено: потрібна змінна ADS_SHEET_ID.</Banner>}
      {r?.state?.error && <Banner>Останній імпорт не вдався: {r.state.error}</Banner>}
      {r?.state && r.state.skipped > 0 && (
        <Banner tone="warn">
          Пропущено рядків: <b className="tabular-nums">{r.state.skipped}</b> з {r.state.read} —{" "}
          {r.state.reasons.map((x) => `${x.reason}: ${x.count} (рядки ${x.rows.join(", ")}${x.count > x.rows.length ? "…" : ""})`).join("; ")}
        </Banner>
      )}
      {r && r.configured && !r.lastDay && !r.state?.error && (
        <Banner tone="info">Даних ще немає — скрипт має заповнювати аркуш «FB → CRM» (формат: docs/ads-feed.md), CRM забирає їх щодня о 08:30–09:30.</Banner>
      )}

      <ExportStrip owner={!!access?.owner} />

      {!r ? (
        <div className="py-10 text-center text-sm text-[var(--text-muted)]">{q.isError ? "Не вдалося завантажити" : "Завантаження…"}</div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2">
            <Kpi label="Витрати" color={FB} value={fmtMoney(t!.spend)} sub={`${n(t!.impressions)} показів`} />
            <Kpi label="Ліди CRM / FB" color="#38bdf8" value={`${t!.crmLeads} / ${t!.fbLeads}`} sub={t!.unmatched ? `${t!.unmatched} без кампанії` : "усі зведені"} />
            <Kpi label="Цільові" color="#a855f7" value={String(t!.targeted)} sub={t!.crmLeads ? `${Math.round((t!.targeted / t!.crmLeads) * 100)}% лідів` : "«Цільовий лід» і далі"} />
            <Kpi label="Продажі" color="#22c55e" value={String(t!.won)} sub={t!.revenue ? fmtMoney(t!.revenue) : "виручки немає"} />
            <Kpi label="Ціна ліда" color="#C98C0A" value={per(t!.spend, leadBase(t!))} sub={t!.crmLeads ? "за лідами CRM" : "за лідами FB"} />
            <Kpi label="Ціна цільового" color="#C98C0A" value={per(t!.spend, t!.targeted)} />
            <Kpi label="Ціна клієнта" color="#22c55e" value={per(t!.spend, t!.won)} />
            <Kpi label="ROAS" color="#22c55e" value={roas(t!)} sub="виручка ÷ витрати" />
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-xs text-[var(--text-muted)]">
            <Scale size={13} className="text-[var(--text-dim)]" />
            <span>Звірка з кешфлоу «Facebook Ads»: <b className="tabular-nums text-[var(--text)]">{fmtMoney(t!.cash)}</b></span>
            <span>таблиця <b className="tabular-nums text-[var(--text)]">{fmtMoney(t!.spend)}</b></span>
            <span className={Math.abs(diff) < 1 ? "text-[#4ade80]" : "text-[#fbbf24]"}>
              {Math.abs(diff) < 1 ? "збігається" : `різниця ${diff > 0 ? "+" : "−"}${fmtMoney(Math.abs(diff))}`}
            </span>
          </div>

          <Burn items={r.burn} />

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
            <div className="flex items-center gap-1 p-2 border-b border-[var(--border)]">
              {([["campaigns", "Кампанії"], ["ads", "Оголошення"], ["months", "По місяцях"]] as const).map(([k, l]) => (
                <button key={k} onClick={() => setView(k)}
                  className={`px-3 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${view === k ? "font-semibold text-[var(--text)] bg-white/[0.07]" : "text-[var(--text-muted)] hover:text-[var(--text)]"}`}>
                  {l}
                </button>
              ))}
            </div>
            {view === "months" ? <Months rows={r.months} /> : <Lines rows={view === "ads" ? r.ads : r.campaigns} ads={view === "ads"} />}
          </div>
          <p className="text-[11px] text-[var(--text-dim)]">
            Ліди CRM — джерело «Таргет», створені в періоді; цільові — усі, крім програшу «не ЦА»; продажі й виручка — виграні з цих лідів. Ціна ліда — за лідами CRM, а де їх не зведено (оголошення без ad_id) — за лідами Facebook.
          </p>
        </>
      )}
    </section>
  );
}

const EVENT_LABEL: Record<ExportEvent, string> = { lead: "лідів", qualified: "цільових", sale: "продажів", lost_not_target: "«не ЦА»" };

// «CRM → Facebook»: lead events appended daily to the sheet for the owner to upload to Facebook.
function ExportStrip({ owner }: { owner: boolean }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const q = useQuery({
    queryKey: ["ads-facebook-export"],
    queryFn: async (): Promise<{ configured: boolean; state: ExportState | null }> => {
      const res = await fetch("/api/ads/facebook/export");
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
  });
  const s = q.data?.state;
  if (!q.data?.configured) return null;

  async function run() {
    setBusy(true);
    try {
      const res = await fetch("/api/ads/facebook/export", { method: "POST" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error ?? "Не вдалося вивантажити");
      const parts = (Object.entries(j.byEvent ?? {}) as [ExportEvent, number][]).map(([k, v]) => `${v} ${EVENT_LABEL[k]}`);
      toast({ kind: "success", title: "Вивантажено в «CRM → Facebook»", text: j.appended ? `Нових подій: ${j.appended} (${parts.join(", ")})` : "Нових подій немає" });
    } catch (e) {
      toastError(e instanceof Error ? e.message : "Помилка");
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: ["ads-facebook-export"] });
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-xs text-[var(--text-muted)]">
      <Upload size={13} className="text-[var(--text-dim)] shrink-0" />
      <div className="min-w-0 flex-1 basis-[200px]">
        <span className="text-[var(--text)]">CRM → Facebook</span>
        <span className="text-[var(--text-dim)]">
          {" · "}
          {s ? <>вивантажено <b className="tabular-nums text-[var(--text)]">{s.total}</b> подій · останнє {ago(s.at)}{s.ok ? ` (+${s.appended})` : ""}</> : "ще не вивантажувалось · щодня о 09:00"}
        </span>
        {s && !s.ok && s.error && <div className="text-[#f87171] break-words">Помилка: {s.error}</div>}
      </div>
      {owner && (
        <button onClick={run} disabled={busy}
          className="h-[30px] flex items-center gap-1.5 px-3 rounded-lg border border-[var(--border)] bg-white/[0.03] text-xs text-[var(--text)] hover:border-white/20 cursor-pointer disabled:opacity-60 transition-colors">
          <RefreshCw size={12} className={busy ? "animate-spin" : ""} /> Вивантажити зараз
        </button>
      )}
    </div>
  );
}

export function Banner({ children, tone = "error" }: { children: React.ReactNode; tone?: "error" | "warn" | "info" }) {
  const c = tone === "error" ? "#f87171" : tone === "warn" ? "#fbbf24" : "#38bdf8";
  return (
    <div className="flex items-start gap-2 rounded-xl border border-dashed px-4 py-2.5 text-xs text-[var(--text-muted)] break-words" style={{ borderColor: `${c}55`, background: `${c}0d` }}>
      <AlertTriangle size={13} className="shrink-0 mt-px" style={{ color: c }} />
      <span className="min-w-0">{children}</span>
    </div>
  );
}

export function Kpi({ label, value, sub, color }: { label: string; value: string; sub?: string; color: string }) {
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 min-w-0">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[var(--text-muted)] truncate"><span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: color }} />{label}</div>
      <div className="mt-1 text-lg font-bold tabular-nums text-[var(--text)] truncate">{value}</div>
      {sub && <div className="text-[11px] text-[var(--text-dim)] truncate">{sub}</div>}
    </div>
  );
}

const BURN_LABEL: Record<FbBurn["kind"], string> = { no_leads: "Витрати без лідів", cpl: "Дорогий лід (> медіани ×1,5)", no_sales: "Ліди без продажів 30+ днів" };

function Burn({ items }: { items: FbBurn[] }) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex items-center gap-2 mb-2">
        <Flame size={14} className="text-[#f97316]" />
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mr-auto">Де горить</h3>
        <span className="text-[11px] tabular-nums text-[var(--text-dim)]">{items.length || ""}</span>
      </div>
      {!items.length && <p className="text-xs text-[var(--text-dim)]">Нічого не горить: усі кампанії з витратами мають ліди, ціна ліда в межах норми.</p>}
      <div className="space-y-1.5">
        {items.slice(0, 12).map((b, i) => (
          <div key={i} className="flex items-start gap-2.5 text-sm">
            <span className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${b.kind === "no_leads" ? "bg-[#f87171]" : b.kind === "cpl" ? "bg-[#fbbf24]" : "bg-[#f97316]"}`} />
            <div className="min-w-0">
              <div className="text-[var(--text)] break-words"><span className="text-[11px] text-[var(--text-dim)]">{BURN_LABEL[b.kind]} · {b.level === "ad" ? "оголошення" : "кампанія"} — </span>{b.name}</div>
              <div className="text-[11px] text-[var(--text-muted)] break-words">{b.detail}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const COLS = ["Витрати", "Покази", "Кліки", "Ліди CRM/FB", "Цільові", "Продажі", "Виручка", "Ціна ліда", "Ціна цільового", "Ціна клієнта", "ROAS"];
const cells = (m: FbMetrics, crmKnown = true) => [
  m.spend ? fmtMoney(m.spend) : "—", n(m.impressions), n(m.clicks), `${crmKnown ? m.crmLeads || "—" : "·"} / ${m.fbLeads || "—"}`, n(m.targeted), n(m.won),
  m.revenue ? fmtMoney(m.revenue) : "—", per(m.spend, leadBase(m, crmKnown)), per(m.spend, m.targeted), per(m.spend, m.won), roas(m),
];

function Lines({ rows, ads }: { rows: FbLine[]; ads: boolean }) {
  if (!rows.length) return <div className="py-10 text-center text-sm text-[var(--text-muted)]">За період немає ні витрат з таблиці, ні лідів «Таргет»</div>;
  return <Table head={ads ? "Оголошення" : "Кампанія"} cols={COLS} rows={rows.map((l) => ({ key: l.key || "none", name: l.name, sub: l.sub, dim: !l.key, vals: cells(l, l.crmKnown) }))} />;
}

function Months({ rows }: { rows: FbMonth[] }) {
  return (
    <Table head="Місяць" cols={[...COLS, "Кешфлоу", "Різниця"]}
      rows={[...rows].reverse().map((m) => ({
        key: m.month, name: periodLabel(m.month), dim: !m.spend && !m.crmLeads,
        vals: [...cells(m), m.cash ? fmtMoney(m.cash) : "—", m.spend || m.cash ? (Math.abs(m.spend - m.cash) < 1 ? "0" : `${m.spend > m.cash ? "+" : "−"}${fmtMoney(Math.abs(m.spend - m.cash))}`) : "—"],
      }))} />
  );
}

export type Row = { key: string; name: string; sub?: string; subTone?: "warn"; dim?: boolean; vals: string[] };

// Desktop — a table (scrolls sideways if narrow, the name column stays); phone — a card per row.
export function Table({ head, rows, cols }: { head: string; rows: Row[]; cols: string[] }) {
  const subCls = (r: Row) => (r.subTone === "warn" ? "text-[#fbbf24]" : "text-[var(--text-dim)]");
  return (
    <>
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-[var(--text-dim)] border-b border-[var(--border)]">
              <th className="sticky left-0 bg-[var(--surface)] text-left font-normal px-4 py-2.5 min-w-[200px]">{head}</th>
              {cols.map((c) => <th key={c} className="text-right font-normal px-2.5 py-2.5 whitespace-nowrap">{c}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className={`border-b border-white/[0.04] last:border-0 hover:bg-white/[0.025] ${r.dim ? "text-[var(--text-dim)]" : "text-[var(--text)]"}`}>
                <td className="sticky left-0 bg-[var(--surface)] px-4 py-2.5 max-w-[280px]">
                  <div className={`truncate ${r.dim ? "italic" : "font-medium"}`} title={r.name}>{r.name}</div>
                  {r.sub && <div className={`text-[11px] ${r.subTone === "warn" ? "whitespace-normal" : "truncate"} ${subCls(r)}`} title={r.sub}>{r.sub}</div>}
                </td>
                {r.vals.map((v, i) => <td key={i} className={`text-right tabular-nums px-2.5 py-2.5 whitespace-nowrap ${i === 0 ? "font-semibold text-[#93c5fd]" : ""}`}>{v}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="md:hidden divide-y divide-white/[0.05]">
        {rows.map((r) => (
          <div key={r.key} className={`px-4 py-3 ${r.dim ? "opacity-60" : ""}`}>
            <div className="text-sm font-medium text-[var(--text)] break-words">{r.name}</div>
            {r.sub && <div className={`text-[11px] break-words ${subCls(r)}`}>{r.sub}</div>}
            <div className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1.5">
              {cols.map((c, i) => (
                <div key={c} className="min-w-0">
                  <div className="text-[10px] text-[var(--text-dim)] truncate">{c}</div>
                  <div className={`text-xs tabular-nums truncate ${i === 0 ? "font-semibold text-[#93c5fd]" : "text-[var(--text)]"}`}>{r.vals[i]}</div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
