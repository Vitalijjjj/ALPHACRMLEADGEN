"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Info, Plus, X } from "lucide-react";
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from "recharts";
import {
  POSITION_HINT, deltaOf, fmtCtr, fmtDelta, fmtInt, fmtPos,
  type DeltaKind, type KeyBlock, type Totals,
} from "@/lib/seo";

export const card = "rounded-2xl border border-[var(--border)] bg-[var(--surface)]";

// ── change vs the previous period: green ↑ = better, red ↓ = worse (position: lower = better) ──
export function DeltaNum({ cur, prev, kind, small }: { cur: number | null; prev: number | null; kind: DeltaKind; small?: boolean }) {
  const d = deltaOf(cur, prev, kind);
  if (!d) return <span className="text-[var(--text-dim)]">—</span>;
  const color = d.good === null ? "var(--text-dim)" : d.good ? "#4ade80" : "#f87171";
  const Arrow = d.good === null ? null : d.good ? ArrowUp : ArrowDown;
  return (
    <span className={`inline-flex items-center gap-0.5 tabular-nums ${small ? "text-[11px]" : "text-xs"}`} style={{ color }}>
      {Arrow && <Arrow size={small ? 10 : 12} />}
      {fmtDelta(d, kind)}
    </span>
  );
}

export function MetricCard({ label, value, cur, prev, kind, color, hint }: {
  label: string; value: string; cur: number | null; prev: number | null; kind: DeltaKind; color: string; hint?: string;
}) {
  return (
    <section className={`relative overflow-hidden ${card} p-4`}>
      <div className="absolute -top-14 -right-10 w-40 h-40 rounded-full blur-3xl opacity-[0.12] pointer-events-none" style={{ background: color }} />
      <div className="relative flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
        <span className="w-2 h-2 rounded-full" style={{ background: color }} />
        {label}
        {hint && <span title={hint} className="text-[var(--text-dim)] cursor-help"><Info size={11} /></span>}
      </div>
      <div className="relative mt-2.5 text-2xl font-bold tabular-nums text-[var(--text)]">{value}</div>
      <div className="relative mt-1 flex items-center gap-1.5 text-[11px] text-[var(--text-dim)]">
        <DeltaNum cur={cur} prev={prev} kind={kind} /> <span>до попереднього періоду</span>
      </div>
    </section>
  );
}

// ── daily chart: Кліки / Покази / CTR / Позиція (position axis inverted: 1 on top) ──
type Metric = "clicks" | "impressions" | "ctr" | "position";
const METRICS: { key: Metric; label: string; color: string }[] = [
  { key: "clicks", label: "Кліки", color: "#4285F4" },
  { key: "impressions", label: "Покази", color: "#a78bfa" },
  { key: "ctr", label: "CTR", color: "#22c55e" },
  { key: "position", label: "Позиція", color: "#f59e0b" },
];
export function DailyChart({ days }: { days: { date: string; clicks: number; impressions: number; ctr: number; position: number | null }[] }) {
  const [m, setM] = useState<Metric>("clicks");
  const meta = METRICS.find((x) => x.key === m)!;
  const fmt = (v: number | null) => (v == null ? "—" : m === "ctr" ? fmtCtr(v) : m === "position" ? fmtPos(v) : fmtInt(v));
  const data = days.map((d) => ({ date: d.date, v: m === "position" ? d.position : m === "ctr" ? (d.impressions ? d.ctr : null) : d[m] }));
  return (
    <section className={`${card} p-3 sm:p-4`}>
      <div className="flex flex-wrap items-center gap-1 mb-3">
        <h2 className="text-sm font-semibold text-[var(--text)] mr-auto">По днях</h2>
        {METRICS.map((x) => (
          <button key={x.key} onClick={() => setM(x.key)}
            className={`px-2.5 py-1 rounded-lg text-xs cursor-pointer transition-colors ${m === x.key ? "text-black font-semibold" : "text-[var(--text-muted)] hover:text-[var(--text)] bg-white/[0.03]"}`}
            style={m === x.key ? { background: x.color } : undefined}>{x.label}</button>
        ))}
      </div>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: -12 }}>
            <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
            <XAxis dataKey="date" tick={{ fill: "#777", fontSize: 10 }} tickFormatter={(d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`} minTickGap={24} axisLine={false} tickLine={false} />
            <YAxis tick={{ fill: "#777", fontSize: 10 }} axisLine={false} tickLine={false} reversed={m === "position"} allowDecimals={m !== "clicks" && m !== "impressions"}
              domain={m === "position" ? [1, "auto"] : [0, "auto"]} tickFormatter={(v: number) => (m === "ctr" ? `${Math.round(v * 1000) / 10}%` : String(v))} />
            <Tooltip
              contentStyle={{ background: "#121215", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 10, fontSize: 12 }}
              labelStyle={{ color: "#aaa" }}
              labelFormatter={(d) => { const s = String(d); return `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`; }}
              formatter={(v) => [fmt(v == null ? null : Number(v)), meta.label]} />
            <Line type="monotone" dataKey="v" stroke={meta.color} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      {m === "position" && <p className="mt-1 text-[10px] text-[var(--text-dim)]">{POSITION_HINT}</p>}
    </section>
  );
}

// ── a table with «Ще N» / «Сховати» ──
export type Col<T> = { label: string; cell: (r: T) => React.ReactNode; right?: boolean; hint?: string };
export function DataList<T>({ title, rows, cols, keyOf, first = 5, hint, empty = "Немає даних за період" }: {
  title: string; rows: T[]; cols: Col<T>[]; keyOf: (r: T) => string; first?: number; hint?: string; empty?: string;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, first);
  // phone: the name on its own full-width line, the numbers under it in equal columns (nothing hidden past the edge);
  // ≥ sm: one row — name + metric columns
  const n = { "--n": cols.length - 1 } as React.CSSProperties;
  const grid = "grid grid-cols-[repeat(var(--n),minmax(0,1fr))] sm:grid-cols-[minmax(0,1fr)_repeat(var(--n),minmax(64px,auto))]";
  return (
    <section className={`${card} p-3 sm:p-4`}>
      <h2 className="text-sm font-semibold text-[var(--text)] mb-2 flex items-center gap-1.5">
        {title} <span className="text-[var(--text-dim)] font-normal tabular-nums">{rows.length}</span>
        {hint && <span title={hint} className="text-[var(--text-dim)] cursor-help"><Info size={12} /></span>}
      </h2>
      {!rows.length ? <p className="text-sm text-[var(--text-dim)] py-2">{empty}</p> : (
        <div>
          <div className={`${grid} gap-x-3 px-1 pb-1.5 text-[10px] uppercase tracking-wider text-[var(--text-dim)] border-b border-white/[0.05]`} style={n}>
            {cols.map((c, i) => <span key={c.label} className={`${c.right ? "text-right" : ""} ${i === 0 ? "hidden sm:block" : ""}`} title={c.hint}>{c.label}</span>)}
          </div>
          {shown.map((r) => (
            <div key={keyOf(r)} className={`${grid} gap-x-3 gap-y-0.5 px-1 py-1.5 text-[13px] border-b border-white/[0.03] last:border-0 hover:bg-white/[0.02] items-center`} style={n}>
              {cols.map((c, i) => <span key={c.label} className={`${c.right ? "text-right tabular-nums" : ""} ${i === 0 ? "col-span-full sm:col-span-1 truncate text-[var(--text)]" : "text-[var(--text-muted)]"}`}>{c.cell(r)}</span>)}
            </div>
          ))}
        </div>
      )}
      {rows.length > first && (
        <button onClick={() => setAll(!all)} className="mt-2 text-xs text-[var(--accent)] hover:underline cursor-pointer">
          {all ? "Сховати" : `Ще ${rows.length - first}`}
        </button>
      )}
    </section>
  );
}

/** Standard metric columns for a row with totals (+ optional previous totals for the change) */
export function metricCols<T extends Totals & { prev?: Totals | null }>(withDelta = false): Col<T>[] {
  return [
    { label: "Кліки", right: true, cell: (r) => <span className="inline-flex flex-col items-end leading-tight"><span className="text-[var(--text)]">{fmtInt(r.clicks)}</span>{withDelta && <DeltaNum cur={r.clicks} prev={r.prev?.clicks ?? null} kind="count" small />}</span> },
    { label: "Покази", right: true, cell: (r) => fmtInt(r.impressions) },
    { label: "CTR", right: true, cell: (r) => fmtCtr(r.ctr) },
    { label: "Позиція", right: true, hint: POSITION_HINT, cell: (r) => <span className="inline-flex flex-col items-end leading-tight"><span>{fmtPos(r.position)}</span>{withDelta && <DeltaNum cur={r.position} prev={r.prev?.position ?? null} kind="position" small />}</span> },
  ];
}

// ── mini position chart (1 on top; green — moved up over the period, red — down) ──
// ── «Ключові запити»: групи як картки (сума кліків і показів, середня позиція, зміна, графік), тап → запити групи ──
const fmtDay = (k: string) => k.split("-").reverse().join(".");

/** Position by day; gaps where there were no impressions; green = got better (lower), red = worse */
export function PosSpark({ values, w = 96, h = 26 }: { values: (number | null)[]; w?: number; h?: number }) {
  const vals = values.filter((v): v is number => v != null);
  if (vals.length < 2) return <span className="text-xs text-[var(--text-dim)]">—</span>;
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const x = (i: number) => (values.length > 1 ? (i / (values.length - 1)) * (w - 4) + 2 : w / 2);
  const y = (v: number) => 2 + ((v - lo) / span) * (h - 4); // bigger position → lower
  const paths: string[] = [];
  let cur = "";
  const lone: [number, number][] = [];
  values.forEach((v, i) => {
    if (v == null) { if (cur) paths.push(cur); cur = ""; return; }
    cur += `${cur ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  if (cur) paths.push(cur);
  // single days between gaps → dots, so they don't vanish
  values.forEach((v, i) => { if (v != null && values[i - 1] == null && values[i + 1] == null) lone.push([x(i), y(v)]); });
  const first = vals[0], last = vals[vals.length - 1];
  const color = last < first - 0.05 ? "#4ade80" : last > first + 0.05 ? "#f87171" : "#94a3b8";
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="inline-block align-middle" aria-hidden>
      {paths.map((d, i) => <path key={i} d={d} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />)}
      {lone.map(([cx, cy], i) => <circle key={`d${i}`} cx={cx} cy={cy} r={1.5} fill={color} />)}
    </svg>
  );
}

export const NO_IMPRESSIONS = "немає показів";
/** A group / query with no impressions in either period: one «немає показів» instead of three «—» */
function NoImpressions() {
  return <span className="col-span-3 self-center text-right text-xs text-[var(--text-dim)]" title="Google не показував цей запит сайту за обидва періоди — це не помилка">{NO_IMPRESSIONS}</span>;
}
const hasImpressions = (b: { cur: Totals; prev: Totals }) => b.cur.impressions > 0 || b.prev.impressions > 0;

function Metric({ label, cur, prev, k }: { label: string; cur: Totals; prev: Totals; k: "clicks" | "impressions" | "position" }) {
  const v = k === "position" ? cur.position : cur[k];
  const show = cur.impressions > 0 || prev.impressions > 0;
  return (
    <span className="flex min-w-0 flex-col items-end leading-tight">
      <span className="text-[10px] uppercase tracking-wider text-[var(--text-dim)] md:hidden">{label}</span>
      <span className="tabular-nums text-[var(--text)]">{!show ? "—" : k === "position" ? fmtPos(cur.position) : fmtInt(v ?? 0)}</span>
      {show && prev.impressions > 0 && (k !== "position" || cur.impressions > 0)
        ? <DeltaNum cur={v} prev={k === "position" ? prev.position : prev[k]} kind={k === "position" ? "position" : "count"} small />
        : <span className="text-[11px] text-[var(--text-dim)]">—</span>}
    </span>
  );
}
const KCOLS = "md:grid-cols-[minmax(0,2.4fr)_repeat(3,minmax(0,1fr))_110px]";
const plural = (n: number, f: [string, string, string]) => {
  const a = n % 10, b = n % 100;
  return `${n} ${a === 1 && b !== 11 ? f[0] : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? f[1] : f[2]}`;
};

export function KeyQueries({ blocks, range, onAdd, onHide }: { blocks: KeyBlock[]; range: { from: string; to: string }; onAdd: (groupId: string, q: string) => Promise<void>; onHide: (keyId: string) => void }) {
  const main = blocks.flatMap((b) => b.keys).find((k) => k.main);
  const [all, setAll] = useState(false);
  const FIRST = 5;
  const shown = all ? blocks : blocks.slice(0, FIRST);
  return (
    <section className={`${card} p-3 sm:p-4 space-y-2`}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h2 className="text-sm font-semibold text-[var(--text)]">Ключові запити · {blocks.length}</h2>
          <p className="text-xs text-[var(--text-dim)] mt-0.5">{fmtDay(range.from)} – {fmtDay(range.to)}, зміна — до попередніх стільки ж днів. Торкніться групи, щоб побачити запити.</p>
        </div>
        {main && (
          <div className="rounded-xl border border-[var(--accent)]/30 bg-[var(--accent)]/[0.07] px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-[var(--text-dim)]">Головний запит</div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-sm text-[var(--text)]">«{main.query}»</span>
              {main.cur.position == null
                ? <span className="text-xs text-[var(--text-dim)]">{NO_IMPRESSIONS}</span>
                : <span className="text-lg font-bold tabular-nums text-[var(--accent)]">{fmtPos(main.cur.position)}</span>}
              <DeltaNum cur={main.cur.position} prev={main.prev.position} kind="position" />
            </div>
          </div>
        )}
      </div>
      {blocks.length > 0 && (
        <div className={`hidden md:grid gap-x-3 px-3 py-1 text-[10px] uppercase tracking-wider text-[var(--text-dim)] ${KCOLS}`}>
          <span>Група</span><span className="text-right">Кліки</span><span className="text-right">Покази</span><span className="text-right" title={POSITION_HINT}>Позиція</span><span className="text-right">По днях</span>
        </div>
      )}
      <ul className="space-y-2">{shown.map((b) => <KeyGroup key={b.id} block={b} onAdd={onAdd} onHide={onHide} />)}</ul>
      {blocks.length > FIRST && (
        <div className="flex justify-center">
          <button onClick={() => setAll(!all)} className="flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-4 h-9 text-sm text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer">
            <ChevronDown size={14} className={all ? "rotate-180" : ""} />{all ? "Згорнути" : `Ще ${blocks.length - FIRST}`}
          </button>
        </div>
      )}
    </section>
  );
}

function KeyGroup({ block, onAdd, onHide }: { block: KeyBlock; onAdd: (groupId: string, q: string) => Promise<void>; onHide: (keyId: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const row = `grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-x-3 gap-y-1 md:items-center ${KCOLS}`;
  return (
    <li>
      <details className="group rounded-xl border border-[var(--border)] bg-white/[0.02]">
        <summary className={`${row} cursor-pointer list-none p-3 [&::-webkit-details-marker]:hidden`}>
          <span className="col-span-4 md:col-span-1 flex min-w-0 items-center gap-2">
            <ChevronDown size={15} className="shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" />
            <span className="min-w-0">
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-semibold text-[var(--text)] break-words">{block.name}</span>
                {block.page && <span className="text-[11px] text-[var(--text-dim)]">{block.page}</span>}
                {block.kind === "BRAND" && <span className="text-[10px] px-1.5 rounded bg-white/[0.06] text-[var(--text-muted)]">брендові</span>}
              </span>
              <span className="block text-xs text-[var(--text-dim)]">{plural(block.keys.length, ["запит", "запити", "запитів"])}</span>
            </span>
          </span>
          {hasImpressions(block) ? <>
            <Metric label="Кліки" cur={block.cur} prev={block.prev} k="clicks" />
            <Metric label="Покази" cur={block.cur} prev={block.prev} k="impressions" />
            <Metric label="Позиція" cur={block.cur} prev={block.prev} k="position" />
          </> : <NoImpressions />}
          <span className="flex justify-end">{hasImpressions(block) && <PosSpark values={block.series} w={88} />}</span>
        </summary>
        <div className="border-t border-[var(--border)] px-3 py-1">
          <ul className="divide-y divide-white/[0.04]">
            {block.keys.map((k) => (
              <li key={k.id} className={`${row} group/row py-2 text-sm`}>
                <span className={`col-span-4 md:col-span-1 min-w-0 flex items-center gap-2 ${k.main ? "text-[var(--accent)]" : "text-[var(--text)]"}`}>
                  <span className="break-words min-w-0">{k.query}</span>
                  <button onClick={() => onHide(k.id)} title="Прибрати запит" className="ml-auto shrink-0 p-1 text-[var(--text-dim)] hover:text-red-400 cursor-pointer md:opacity-0 md:group-hover/row:opacity-100"><X size={13} /></button>
                </span>
                {hasImpressions(k) ? <>
                  <Metric label="Кліки" cur={k.cur} prev={k.prev} k="clicks" />
                  <Metric label="Покази" cur={k.cur} prev={k.prev} k="impressions" />
                  <Metric label="Позиція" cur={k.cur} prev={k.prev} k="position" />
                </> : <NoImpressions />}
                <span className="flex justify-end">{hasImpressions(k) && <PosSpark values={k.series} w={88} />}</span>
              </li>
            ))}
            {!block.keys.length && <li className="py-2 text-xs text-[var(--text-dim)]">Запитів немає — додай «＋ запит»</li>}
          </ul>
          {adding ? (
            <form className="flex gap-2 py-2" onSubmit={async (e) => { e.preventDefault(); if (!text.trim()) return; await onAdd(block.id, text); setText(""); setAdding(false); }}>
              <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="точний запит, як у Google"
                className="flex-1 min-w-0 bg-white/[0.04] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]" />
              <button className="px-3 rounded-lg text-xs font-semibold text-black cursor-pointer" style={{ background: "var(--accent)" }}>Додати</button>
              <button type="button" onClick={() => setAdding(false)} className="px-2 text-xs text-[var(--text-muted)] cursor-pointer">Скасувати</button>
            </form>
          ) : (
            <button onClick={() => setAdding(true)} className="flex items-center gap-1 py-2 text-xs text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer"><Plus size={12} /> запит</button>
          )}
        </div>
      </details>
    </li>
  );
}
