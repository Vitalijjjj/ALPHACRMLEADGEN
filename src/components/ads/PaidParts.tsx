"use client";

// Building blocks of «Платний трафік»: tiles, funnel, alerts, tables, month chart.
import { Fragment, useState } from "react";
import { Ban, CheckCircle2, ChevronRight, Clock, TrendingUp, Unlink, Wallet } from "lucide-react";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtMoney } from "@/lib/finance";
import { afterAds, perOf, roi, type PaidAlert, type PaidLine, type PaidMetrics, type PaidMonth } from "@/lib/paidTraffic";

export const money = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : fmtMoney(v));
export const num = (v: number) => (v ? v.toLocaleString("uk-UA").replace(/ /g, " ") : "—");
export const price = (spend: number, n: number) => money(perOf(spend, n));
export const pctOf = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");
export const roiLabel = (m: PaidMetrics) => { const r = roi(m); return r == null ? "—" : `${r >= 0 ? "+" : ""}${Math.round(r * 100)}%`; };
const MONTHS = ["січ", "лют", "бер", "кві", "тра", "чер", "лип", "сер", "вер", "жов", "лис", "гру"];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;

export const card = "rounded-2xl border border-[var(--border)] bg-[var(--surface)]";

export function Tile({ label, value, sub, color, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; color: string; tone?: "good" | "bad" }) {
  return (
    <div className={`${card} relative overflow-hidden px-4 py-3`}>
      <div className="absolute -top-12 -right-8 w-32 h-32 rounded-full blur-3xl opacity-[0.10] pointer-events-none" style={{ background: color }} />
      <div className="relative flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
        <span className="w-1.5 h-1.5 rounded-full" style={{ background: color }} />{label}
      </div>
      <div className="relative mt-1 text-xl sm:text-2xl font-bold tabular-nums" style={{ color: tone === "good" ? "#4ade80" : tone === "bad" ? "#f87171" : "var(--text)" }}>{value}</div>
      {sub && <div className="relative mt-0.5 text-[11px] text-[var(--text-dim)] truncate">{sub}</div>}
    </div>
  );
}

// Ліди → Цільові → Інвойси → Продажі: how many reach every step and the conversion between them
export function Funnel({ m, isFb }: { m: PaidMetrics; isFb: boolean }) {
  const steps: { label: string; v: number; color: string; hint: string }[] = [
    ...(isFb ? [{ label: "Ліди у Facebook", v: m.fbLeads, color: "#3b82f6", hint: "ліди за підрахунком Facebook" }] : []),
    { label: "Ліди в CRM", v: m.leads, color: "#38bdf8", hint: "ліди цього трафіку в CRM" },
    { label: "Цільові", v: m.targeted, color: "#a78bfa", hint: "дійшли до «Цільовий лід» або далі (без «не ЦА»)" },
    { label: "Інвойси", v: m.invoices, color: "#eab308", hint: "дійшли до «Інвойс» або далі" },
    { label: "Продажі", v: m.won, color: "#22c55e", hint: "виграні" },
  ];
  const max = Math.max(1, ...steps.map((s) => s.v));
  return (
    <div className={`${card} p-4`}>
      <div className="flex items-center gap-2 mb-3">
        <h3 className="text-sm font-semibold text-[var(--text)] mr-auto">Воронка</h3>
        <span className="text-[11px] text-[var(--text-dim)]">% — від попереднього кроку</span>
      </div>
      <div className="space-y-2">
        {steps.map((s, i) => {
          const prev = i > 0 ? steps[i - 1].v : null;
          return (
            <div key={s.label} className="grid grid-cols-[100px_minmax(0,1fr)_40px] sm:grid-cols-[120px_minmax(0,1fr)_44px] items-center gap-3" title={s.hint}>
              <span className="text-xs text-[var(--text-muted)]">{s.label}</span>
              <div className="h-7 rounded-lg bg-white/[0.03] overflow-hidden">
                <div className="h-full rounded-lg flex items-center px-2 text-xs font-semibold text-black/80 tabular-nums transition-[width] duration-300"
                  style={{ width: `${Math.max(s.v ? 6 : 0, (s.v / max) * 100)}%`, background: s.color }}>{s.v || ""}</div>
              </div>
              <span className="text-right text-xs tabular-nums text-[var(--text-muted)]">
                {prev == null ? "" : pctOf(s.v, prev)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const ALERT_ICON = { dead: Ban, cpl: TrendingUp, unprocessed: Clock, gap: Unlink, unpaid: Wallet } as const;
const TONE = { red: { fg: "#f87171", bg: "rgba(248,113,113,0.10)" }, amber: { fg: "#fbbf24", bg: "rgba(251,191,36,0.10)" } };

function AlertCard({ a }: { a: PaidAlert }) {
  const [all, setAll] = useState(false);
  const Icon = ALERT_ICON[a.kind];
  const t = TONE[a.tone];
  const items = a.items ?? [];
  const shown = all ? items : items.slice(0, 3);
  return (
    <div className="rounded-xl border border-[var(--border)] bg-white/[0.02] px-3 py-2.5">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 w-7 h-7 rounded-lg grid place-items-center shrink-0" style={{ background: t.bg, color: t.fg }}><Icon size={14} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-3">
            <span className="text-[13px] font-semibold text-[var(--text)] mr-auto">{a.title}</span>
            <span className="text-[13px] font-semibold tabular-nums whitespace-nowrap" style={{ color: t.fg }}>{a.value}</span>
          </div>
          {a.note && <div className="text-[11.5px] text-[var(--text-dim)] mt-0.5">{a.note}</div>}
        </div>
      </div>
      {items.length > 0 && (
        <div className="mt-2 ml-10 space-y-1">
          {shown.map((it, i) => (
            <div key={i} className="flex items-center gap-2 text-[12px]" title={it.name}>
              {it.date && <span className="shrink-0 rounded px-1.5 py-px text-[10px] tabular-nums text-[var(--text-muted)] bg-white/[0.05]">{it.date}</span>}
              <span className="truncate text-[var(--text-muted)] mr-auto">{it.name}</span>
              <span className="shrink-0 tabular-nums text-[var(--text)]">{it.value}</span>
            </div>
          ))}
          {items.length > 3 && (
            <button onClick={() => setAll(!all)} className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer">
              {all ? "Згорнути" : `Ще ${items.length - 3}`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Alerts({ items }: { items: PaidAlert[] }) {
  return (
    <div className={`${card} p-4`}>
      <div className="flex items-center gap-2 mb-3">
        <h3 className="text-sm font-semibold text-[var(--text)] mr-auto">Що потребує уваги</h3>
        {items.length > 0 && <span className="text-[11px] text-[var(--text-dim)]">{items.length}</span>}
      </div>
      {items.length ? (
        <div className="space-y-2">{items.map((a) => <AlertCard key={a.kind} a={a} />)}</div>
      ) : (
        <div className="flex items-center gap-2 text-[13px] text-[#4ade80]"><CheckCircle2 size={14} /> Усе в порядку — проблем не знайдено</div>
      )}
    </div>
  );
}

// ── tables ──
export type Col = { h: string; tip?: string; cell: (m: PaidLine) => React.ReactNode; w?: string };

/** Campaign table; rows with children (ads) open on click. */
export function LineTable({ rows, cols, childrenOf, first = "Кампанія", onRow, empty, total }: {
  rows: PaidLine[]; cols: Col[]; childrenOf?: (r: PaidLine) => PaidLine[]; first?: string;
  onRow?: (r: PaidLine) => void; empty: string; total?: PaidLine;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [all, setAll] = useState(false);
  const busy = rows.filter((r) => r.spend > 0 || r.leads > 0 || r.fbLeads > 0 || r.won > 0);
  const list = all ? rows : busy;
  const grid = { gridTemplateColumns: `minmax(220px,2.2fr) ${cols.map((c) => c.w ?? "minmax(78px,1fr)").join(" ")}` };
  const toggle = (k: string) => setOpen((s) => { const x = new Set(s); if (x.has(k)) x.delete(k); else x.add(k); return x; });
  const minW = 240 + cols.length * 90;
  return (
    <div className={`${card} overflow-hidden`}>
      <div className="overflow-x-auto">
        <div style={{ minWidth: minW }}>
          <div className="grid items-end gap-x-2 px-4 py-2.5 text-[10px] uppercase tracking-wider text-[var(--text-dim)] border-b border-[var(--border)]" style={grid}>
            <span>{first}</span>
            {cols.map((c) => <span key={c.h} className="text-right" title={c.tip}>{c.h}</span>)}
          </div>
          {!list.length && <div className="py-10 text-center text-sm text-[var(--text-muted)]">{empty}</div>}
          {list.map((r) => {
            const kids = childrenOf?.(r) ?? [];
            const isOpen = open.has(r.key);
            const clickable = kids.length > 0 || !!onRow;
            return (
              <Fragment key={r.key || "_none"}>
                <div onClick={() => (kids.length ? toggle(r.key) : onRow?.(r))}
                  className={`grid items-center gap-x-2 px-4 py-2.5 border-b border-white/[0.04] transition-colors ${clickable ? "cursor-pointer hover:bg-white/[0.025]" : ""} ${r.key ? "" : "text-[var(--text-dim)]"}`} style={grid}>
                  <span className="min-w-0 flex items-center gap-1.5">
                    {childrenOf && <ChevronRight size={14} className={`shrink-0 text-[var(--text-dim)] transition-transform ${isOpen ? "rotate-90" : ""} ${kids.length ? "" : "opacity-0"}`} />}
                    <span className={`min-w-0 truncate text-sm ${r.key ? "font-medium text-[var(--text)]" : "italic"}`} title={r.name}>{r.name}</span>
                    {kids.length > 1 && <span className="shrink-0 text-[10px] text-[var(--text-dim)]">{kids.length} огол.</span>}
                  </span>
                  {cols.map((c) => <span key={c.h} className="text-right text-sm tabular-nums">{c.cell(r)}</span>)}
                </div>
                {isOpen && kids.map((a) => (
                  <div key={a.key} className="grid items-center gap-x-2 pl-10 pr-4 py-2 border-b border-white/[0.03] bg-white/[0.015]" style={grid}>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] text-[var(--text)]" title={a.name}>{a.name}</span>
                      {a.sub && <span className="block truncate text-[10px] text-[var(--text-dim)]">{a.sub}</span>}
                    </span>
                    {cols.map((c) => <span key={c.h} className="text-right text-[13px] tabular-nums">{c.cell(a)}</span>)}
                  </div>
                ))}
              </Fragment>
            );
          })}
          {total && list.length > 0 && (
            <div className="grid items-center gap-x-2 px-4 py-2.5 border-t border-white/[0.08] bg-white/[0.02] font-semibold" style={grid}>
              <span className={`text-sm text-[var(--text)] ${childrenOf ? "pl-5" : ""}`}>Разом</span>
              {cols.map((c) => <span key={c.h} className="text-right text-sm tabular-nums">{c.cell(total)}</span>)}
            </div>
          )}
        </div>
      </div>
      {rows.length > busy.length && (
        <button onClick={() => setAll((v) => !v)} className="w-full py-2 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] border-t border-white/[0.05] cursor-pointer">
          {all ? "лише з витратами або лідами" : `показати всі (${rows.length})`}
        </button>
      )}
    </div>
  );
}

// ── months chart ──
export function MonthsChart({ months, mode }: { months: PaidMonth[]; mode: "sales" | "payback" }) {
  const data = months.map((m) => ({
    m: monthLabel(m.month), spend: Math.round(m.spend),
    cpl: perOf(m.spend, m.leads) ? Math.round(m.spend / m.leads) : null,
    cpt: perOf(m.spend, m.targeted) ? Math.round(m.spend / m.targeted) : null,
    cps: perOf(m.spend, m.won) ? Math.round(m.spend / m.won) : null,
    net: Math.round(m.net), after: Math.round(afterAds(m)),
  }));
  const fmt = (v: unknown) => (v == null ? "—" : fmtMoney(Number(v)));
  return (
    <div className={`${card} p-4`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-3">
        <h3 className="text-sm font-semibold text-[var(--text)] mr-auto">По місяцях</h3>
        {(mode === "sales"
          ? [["#f472b6", "Витрачено"], ["#C98C0A", "Ціна ліда"], ["#a78bfa", "Ціна цільового"], ["#22c55e", "Ціна продажу"]]
          : [["#f472b6", "Витрачено"], ["#4ade80", "Чистими з клієнтів"]]
        ).map(([c, l]) => <span key={l} className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: c }} />{l}</span>)}
      </div>
      <div className="h-[220px]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
            <XAxis dataKey="m" tick={{ fill: "#8b8b93", fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis yAxisId="a" tick={{ fill: "#8b8b93", fontSize: 10 }} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}к` : String(v))} />
            {mode === "sales" && <YAxis yAxisId="b" orientation="right" tick={{ fill: "#8b8b93", fontSize: 10 }} axisLine={false} tickLine={false} width={44} tickFormatter={(v) => String(v)} />}
            <Tooltip contentStyle={{ background: "#141416", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 10, fontSize: 12 }} labelStyle={{ color: "#e5e5e5" }}
              formatter={(v, n) => [fmt(v), n === "spend" ? "Витрачено" : n === "cpl" ? "Ціна ліда" : n === "cpt" ? "Ціна цільового" : n === "cps" ? "Ціна продажу" : "Чистими з клієнтів"]} />
            <Bar yAxisId="a" dataKey="spend" fill="#f472b6" fillOpacity={0.55} radius={[4, 4, 0, 0]} maxBarSize={34} isAnimationActive={false} />
            {mode === "payback" && <Bar yAxisId="a" dataKey="net" fill="#4ade80" fillOpacity={0.7} radius={[4, 4, 0, 0]} maxBarSize={34} isAnimationActive={false} />}
            {mode === "sales" && <Line yAxisId="b" type="monotone" dataKey="cpl" stroke="#C98C0A" strokeWidth={2} dot={{ r: 2.5 }} connectNulls isAnimationActive={false} />}
            {mode === "sales" && <Line yAxisId="b" type="monotone" dataKey="cpt" stroke="#a78bfa" strokeWidth={2} dot={{ r: 2.5 }} connectNulls isAnimationActive={false} />}
            {/* sale price is in thousands — on the spend axis, not next to the lead prices */}
            {mode === "sales" && <Line yAxisId="a" type="monotone" dataKey="cps" stroke="#22c55e" strokeWidth={2} strokeDasharray="5 3" dot={{ r: 3 }} connectNulls isAnimationActive={false} />}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
