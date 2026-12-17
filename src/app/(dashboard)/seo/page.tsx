"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Download, RefreshCw, Search } from "lucide-react";
import DashHeader from "@/components/dashboard/DashHeader";
import { toast, toastError } from "@/components/ui/toast";
import { useAccess } from "@/lib/useAccess";
import {
  BRAND_MODES, DEVICES, POSITION_HINT, SEO_DOMAIN, addDays, addMonths, countryName, deviceName, fmtCtr, fmtInt, fmtPos, gscEndDay,
  type BrandMode, type QueryRow, type Row, type SeoReport,
} from "@/lib/seo";
import { DailyChart, DataList, KeyQueries, MetricCard, card, metricCols } from "@/components/seo/SeoParts";
import SeoPositions from "@/components/seo/SeoPositions";

const RANGES: { key: string; label: string; from: (end: string) => string }[] = [
  { key: "7", label: "7 днів", from: (e) => addDays(e, -6) },
  { key: "28", label: "28 днів", from: (e) => addDays(e, -27) },
  { key: "3m", label: "3 міс", from: (e) => addDays(addMonths(e, -3), 1) },
  { key: "6m", label: "6 міс", from: (e) => addDays(addMonths(e, -6), 1) },
  { key: "16m", label: "16 міс", from: (e) => addDays(addMonths(e, -16), 1) },
];
const fmtDay = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const chip = (on: boolean) =>
  `px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${on ? "bg-[var(--accent)] text-black" : "text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/[0.04]"}`;
const group = "flex items-center gap-0.5 p-0.5 rounded-xl border border-[var(--border)] bg-[var(--surface)]";
const selectCls = "h-[34px] bg-[var(--surface)] border border-[var(--border)] rounded-xl px-2.5 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)] cursor-pointer";

// «Дашборд → SEO»: Google Search Console сайту alphadigitalua.com (як у маркетинг-CRM) + ручні позиції.
export default function SeoPage() {
  const qc = useQueryClient();
  const { access } = useAccess();
  const end = gscEndDay();
  const [rangeKey, setRangeKey] = useState("28");
  const [custom, setCustom] = useState({ from: addDays(end, -27), to: end });
  const [brand, setBrand] = useState<BrandMode>("all");
  const [country, setCountry] = useState("ukr"); // the site sells in Ukraine — other countries skew positions
  const [device, setDevice] = useState("");
  const [q, setQ] = useState("");
  const [qInput, setQInput] = useState("");
  const [syncing, setSyncing] = useState(false);

  const range = rangeKey === "custom" ? custom : { from: RANGES.find((r) => r.key === rangeKey)!.from(end), to: end };
  const params = useMemo(() => {
    const p = new URLSearchParams({ from: range.from, to: range.to, brand });
    if (country) p.set("country", country);
    if (device) p.set("device", device);
    if (q) p.set("q", q);
    return p.toString();
  }, [range.from, range.to, brand, country, device, q]);

  const report = useQuery({
    queryKey: ["seo-report", params],
    queryFn: async (): Promise<SeoReport> => {
      const res = await fetch(`/api/seo?${params}`);
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
    placeholderData: (prev) => prev,
  });
  const r = report.data;
  const st = r?.status;
  const noKey = st && st.key.state !== "ok";
  const noData = st && !st.dataTo;

  async function sync() {
    setSyncing(true);
    try {
      const res = await fetch("/api/seo/sync", { method: "POST" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) throw new Error(j.error ?? "Не вдалося оновити");
      toast({ kind: "success", title: "Search Console оновлено", text: j.historyDone ? "Історія за 16 місяців завантажена" : "Частину історії завантажено — натисни ще раз або дочекайся щоденного оновлення" });
      qc.invalidateQueries({ queryKey: ["seo-report"] });
    } catch (e) {
      toastError(e instanceof Error ? e.message : "Помилка");
      qc.invalidateQueries({ queryKey: ["seo-report"] });
    } finally {
      setSyncing(false);
    }
  }

  async function addKey(groupId: string, query: string) {
    const res = await fetch("/api/seo/keys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groupId, query }) });
    if (!res.ok) { toastError((await res.json().catch(() => ({}))).error ?? "Не вдалося додати"); return; }
    qc.invalidateQueries({ queryKey: ["seo-report"] });
  }
  async function hideKey(id: string) {
    await fetch(`/api/seo/keys?id=${id}`, { method: "DELETE" });
    qc.invalidateQueries({ queryKey: ["seo-report"] });
  }

  const cols = metricCols<Row>();
  const qCols = metricCols<QueryRow>(true);

  return (
    <div className="p-3 sm:p-6 space-y-4 relative">
      <DashHeader tab="seo" right={access?.owner && (
        <button onClick={sync} disabled={syncing || !!noKey}
          className="h-[38px] flex items-center gap-1.5 px-3.5 rounded-xl text-sm font-semibold text-black cursor-pointer hover:brightness-110 transition-[filter] disabled:opacity-50" style={{ background: "var(--accent)" }}
          title="Підтягнути свіжі дні з Search Console і дозавантажити історію (до 16 міс.)">
          <RefreshCw size={14} className={syncing ? "animate-spin" : ""} /> {st?.property?.historyDone ? "Оновити" : "Оновити / Завантажити історію"}
        </button>
      )} />

      <p className="text-xs text-[var(--text-muted)] -mt-2">
        {SEO_DOMAIN} · Google Search Console
        {st?.dataTo && <> · дані {fmtDay(st.dataFrom!)} – {fmtDay(st.dataTo)}</>}
        {st?.property && !st.property.historyDone && st.property.cursor && <> · історія завантажена від {fmtDay(st.property.cursor)}</>}
      </p>

      {noKey && <Banner title="Search Console ще не підключено">
        Потрібен ключ службового акаунта: локально — <code>GSC_SA_FILE</code> у <code>.env.local</code>, на Vercel — <code>GSC_SA_KEY</code> (JSON у base64).
        {st?.key.state === "bad_file" && <> Помилка ключа: {st.key.reason}.</>}
      </Banner>}
      {!noKey && st?.property?.lastError && <Banner title={st.property.access ? "Search Console повернув помилку" : `Немає доступу до ${SEO_DOMAIN} у Search Console`}>
        {st.property.lastError}
        {!st.property.access && st.key.email && <> Email службового акаунта: <b className="text-[var(--text)] break-all">{st.key.email}</b>.</>}
      </Banner>}
      {!noKey && noData && !st?.property?.lastError && <Banner title="Даних ще немає" tone="info">
        Додай службовий акаунт {st?.key.email ? <b className="text-[var(--text)]">{st.key.email}</b> : "CRM"} у Search Console сайту (Налаштування → Користувачі та дозволи → «Обмежений») і натисни «Оновити / Завантажити історію».
      </Banner>}

      {/* filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className={`${group} overflow-x-auto max-w-full`}>
          {RANGES.map((x) => <button key={x.key} onClick={() => setRangeKey(x.key)} className={chip(rangeKey === x.key)}>{x.label}</button>)}
          <button onClick={() => { setCustom(range); setRangeKey("custom"); }} className={chip(rangeKey === "custom")}>Свій</button>
        </div>
        {rangeKey === "custom" && (
          <div className="flex items-center gap-1.5">
            <input type="date" value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} className={selectCls} style={{ colorScheme: "dark" }} />
            <span className="text-[var(--text-dim)]">–</span>
            <input type="date" value={custom.to} max={end} onChange={(e) => setCustom({ ...custom, to: e.target.value })} className={selectCls} style={{ colorScheme: "dark" }} />
          </div>
        )}
        <div className={group}>
          {BRAND_MODES.map(([k, l]) => <button key={k} onClick={() => setBrand(k)} className={chip(brand === k)}>{l}</button>)}
        </div>
        <select value={country} onChange={(e) => setCountry(e.target.value)} className={selectCls} aria-label="Країна">
          <option value="">Усі країни</option>
          {(r?.countryOptions ?? []).map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
        </select>
        <select value={device} onChange={(e) => setDevice(e.target.value)} className={selectCls} aria-label="Пристрій">
          <option value="">Усі пристрої</option>
          {DEVICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <form onSubmit={(e) => { e.preventDefault(); setQ(qInput.trim()); }} className="relative">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-dim)]" />
          <input value={qInput} onChange={(e) => { setQInput(e.target.value); if (!e.target.value) setQ(""); }} placeholder="Запит містить…"
            className={`${selectCls} pl-7 w-44 cursor-text`} />
        </form>
        <ExportMenu params={params} disabled={!st?.dataTo} />
      </div>

      <p className="text-[11px] text-[var(--text-dim)] -mt-1">
        {fmtDay(range.from)} – {fmtDay(range.to)}{r && <> · порівняння з {fmtDay(r.prevRange.from)} – {fmtDay(r.prevRange.to)}</>}
        {r?.fromQueryTable && <> · з фільтром за запитом / брендом рахується з таблиці запитів (Google ховає рідкісні запити, тож сума менша)</>}
      </p>

      <div className={`grid grid-cols-2 lg:grid-cols-4 gap-2.5 transition-opacity ${report.isFetching ? "opacity-70" : ""}`}>
        <MetricCard label="Кліки" color="#4285F4" value={r ? fmtInt(r.cur.clicks) : "—"} cur={r?.cur.clicks ?? null} prev={r?.prev.clicks ?? null} kind="count" />
        <MetricCard label="Покази" color="#a78bfa" value={r ? fmtInt(r.cur.impressions) : "—"} cur={r?.cur.impressions ?? null} prev={r?.prev.impressions ?? null} kind="count" />
        <MetricCard label="CTR" color="#22c55e" value={r ? fmtCtr(r.cur.ctr) : "—"} cur={r?.cur.ctr ?? null} prev={r?.prev.ctr ?? null} kind="ctr" />
        <MetricCard label="Середня позиція" color="#f59e0b" value={r ? fmtPos(r.cur.position) : "—"} cur={r?.cur.position ?? null} prev={r?.prev.position ?? null} kind="position" hint={POSITION_HINT} />
      </div>

      {r && <DailyChart days={r.days} />}

      {r && <KeyQueries blocks={r.keys} range={r.range} onAdd={addKey} onHide={hideKey} />}

      {r && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          <DataList title="Запити" rows={r.queries} keyOf={(x) => x.key} first={10}
            cols={[{ label: "Запит", cell: (x: QueryRow) => <span title={x.key}>{x.key}</span> }, ...qCols]} />
          <DataList title="Сторінки" rows={r.pages} keyOf={(x) => x.key} first={10}
            hint="Сторінки — окремий зріз Google: не залежать від країни, пристрою чи запиту"
            cols={[{ label: "Сторінка", cell: (x: Row) => <a href={x.key} target="_blank" rel="noreferrer" className="hover:text-[var(--accent)]" title={x.key}>{x.key.replace(/^https?:\/\/(www\.)?[^/]+/, "") || "/"}</a> }, ...cols]} />
          <DataList title="Пристрої" rows={r.devices} keyOf={(x) => x.key}
            cols={[{ label: "Пристрій", cell: (x: Row) => deviceName(x.key) }, ...cols]} />
          <DataList title="Країни" rows={r.countries} keyOf={(x) => x.key}
            cols={[{ label: "Країна", cell: (x: Row) => countryName(x.key) }, ...cols]} />
        </div>
      )}

      <SeoPositions />
    </div>
  );
}

// «Експорт (CSV)»: two files with the same filters as the page — queries (× country × device) and pages.
function ExportMenu({ params, disabled }: { params: string; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  const item = "block px-3 py-2 rounded-lg hover:bg-white/[0.05] text-[var(--text)]";
  return (
    <div ref={ref} className="relative sm:ml-auto">
      <button onClick={() => setOpen(!open)} disabled={disabled} aria-expanded={open}
        className={`${selectCls} flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-default`} title="Вивантажити з поточними фільтрами">
        <Download size={13} /> Експорт (CSV)
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-64 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1 text-xs shadow-xl">
          <a href={`/api/seo/export?kind=queries&${params}`} download onClick={() => setOpen(false)} className={item}>
            Запити<span className="block text-[var(--text-dim)]">запит, сторінка, країна, пристрій, зміна до попереднього періоду</span>
          </a>
          <a href={`/api/seo/export?kind=pages&${params}`} download onClick={() => setOpen(false)} className={item}>
            Сторінки<span className="block text-[var(--text-dim)]">лише період: Google дає сторінки без країни й пристрою</span>
          </a>
        </div>
      )}
    </div>
  );
}

function Banner({ title, children, tone = "warn" }: { title: string; children: React.ReactNode; tone?: "warn" | "info" }) {
  const c = tone === "warn" ? "#f59e0b" : "#38bdf8";
  return (
    <div className={`${card} p-3 flex gap-2.5 text-xs text-[var(--text-muted)]`} style={{ borderColor: `${c}55`, background: `${c}0d` }}>
      <AlertTriangle size={15} className="shrink-0 mt-0.5" style={{ color: c }} />
      <div><div className="text-sm font-semibold text-[var(--text)] mb-0.5">{title}</div>{children}</div>
    </div>
  );
}
