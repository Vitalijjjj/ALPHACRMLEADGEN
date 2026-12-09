"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Info, Plus, X } from "lucide-react";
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
export function Sparkline({ values }: { values: (number | null)[] }) {
  const pts = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v != null);
  if (pts.length < 2) return <span className="inline-block w-[72px] text-center text-[10px] text-[var(--text-dim)]">—</span>;
  const W = 72, H = 22;
  const min = Math.min(...pts.map((p) => p.v)), max = Math.max(...pts.map((p) => p.v));
  const x = (i: number) => (values.length > 1 ? (i / (values.length - 1)) * W : W / 2);
  const y = (v: number) => (max === min ? H / 2 : 2 + ((v - min) / (max - min)) * (H - 4)); // smaller position → higher
  const up = pts[pts.length - 1].v < pts[0].v, same = pts[pts.length - 1].v === pts[0].v;
  const color = same ? "#94a3b8" : up ? "#4ade80" : "#f87171";
  return (
    <svg width={W} height={H} className="inline-block align-middle" aria-hidden>
      <polyline fill="none" stroke={color} strokeWidth={1.5} points={pts.map((p) => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ")} />
    </svg>
  );
}

// ── «Ключові запити» ──
export function KeyQueries({ blocks, onAdd, onHide }: { blocks: KeyBlock[]; onAdd: (groupId: string, q: string) => Promise<void>; onHide: (keyId: string) => void }) {
  const main = blocks.flatMap((b) => b.keys).find((k) => k.main);
  return (
    <section className={`${card} p-3 sm:p-4 space-y-4`}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h2 className="text-sm font-semibold text-[var(--text)]">Ключові запити</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">Позиція за період (менше = краще), зміна до попереднього періоду і графік позиції по днях.</p>
        </div>
        {main && (
          <div className="rounded-xl border border-[var(--accent)]/30 bg-[var(--accent)]/[0.07] px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-[var(--text-dim)]">Головний запит</div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-sm text-[var(--text)]">«{main.query}»</span>
              <span className="text-lg font-bold tabular-nums text-[var(--accent)]">{fmtPos(main.cur.position)}</span>
              <DeltaNum cur={main.cur.position} prev={main.prev.position} kind="position" />
            </div>
          </div>
        )}
      </div>
      {blocks.map((b) => <KeyGroup key={b.id} block={b} onAdd={onAdd} onHide={onHide} />)}
    </section>
  );
}

function KeyGroup({ block, onAdd, onHide }: { block: KeyBlock; onAdd: (groupId: string, q: string) => Promise<void>; onHide: (keyId: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [all, setAll] = useState(false);
  const keys = all ? block.keys : block.keys.slice(0, 6);
  const grid = "grid grid-cols-[minmax(0,1fr)_56px_60px_64px_76px_20px] sm:grid-cols-[minmax(0,1fr)_64px_70px_72px_84px_20px] gap-x-2 items-center";
  return (
    <div>
      <div className="flex items-center gap-2 mb-1">
        <h3 className="text-[13px] font-semibold text-[var(--text)]">{block.name}</h3>
        {block.kind === "BRAND" && <span className="text-[10px] px-1.5 rounded bg-white/[0.06] text-[var(--text-muted)]">брендові</span>}
        {block.page && <span className="text-[11px] text-[var(--text-dim)]">{block.page}</span>}
        <button onClick={() => setAdding(!adding)} className="ml-auto flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer"><Plus size={12} /> запит</button>
      </div>
      {adding && (
        <form className="flex gap-2 mb-2" onSubmit={async (e) => { e.preventDefault(); if (!text.trim()) return; await onAdd(block.id, text); setText(""); setAdding(false); }}>
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="точний запит, як у Google"
            className="flex-1 bg-white/[0.04] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]" />
          <button className="px-3 rounded-lg text-xs font-semibold text-black cursor-pointer" style={{ background: "var(--accent)" }}>Додати</button>
        </form>
      )}
      <div className={`${grid} px-1 pb-1 text-[10px] uppercase tracking-wider text-[var(--text-dim)] border-b border-white/[0.05]`}>
        <span><span className="hidden sm:inline">Запит</span></span><span className="text-right" title={POSITION_HINT}>Позиція</span><span className="text-right">Кліки</span><span className="text-right">Покази</span><span className="text-center">Динаміка</span><span />
      </div>
      {keys.map((k) => (
        <div key={k.id} className={`${grid} group px-1 py-1 text-[13px] border-b border-white/[0.03] last:border-0`}>
          {/* phone: the query on its own full-width line, the numbers under it (otherwise it shrinks to «р…») */}
          <span className={`col-span-full sm:col-span-1 truncate ${k.main ? "text-[var(--accent)]" : "text-[var(--text)]"}`} title={k.query}>{k.query}</span>
          <span className="sm:hidden" />
          <span className="text-right tabular-nums flex flex-col items-end leading-tight">
            <span className="text-[var(--text)]">{fmtPos(k.cur.position)}</span>
            {k.cur.impressions > 0 && <DeltaNum cur={k.cur.position} prev={k.prev.position} kind="position" small />}
          </span>
          <span className="text-right tabular-nums text-[var(--text-muted)]">{k.cur.impressions ? fmtInt(k.cur.clicks) : "—"}</span>
          <span className="text-right tabular-nums text-[var(--text-muted)]">{k.cur.impressions ? fmtInt(k.cur.impressions) : "—"}</span>
          <span className="text-center"><Sparkline values={k.series} /></span>
          <button onClick={() => onHide(k.id)} title="Прибрати ключ" className="opacity-0 group-hover:opacity-100 text-[var(--text-dim)] hover:text-red-400 cursor-pointer"><X size={12} /></button>
        </div>
      ))}
      {!block.keys.length && <p className="text-xs text-[var(--text-dim)] py-1.5">Ключів немає — додай «＋ запит»</p>}
      {block.keys.length > 6 && (
        <button onClick={() => setAll(!all)} className="mt-1 text-xs text-[var(--accent)] hover:underline cursor-pointer">{all ? "Сховати" : `Ще ${block.keys.length - 6}`}</button>
      )}
    </div>
  );
}
