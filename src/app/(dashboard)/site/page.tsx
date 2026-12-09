"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import DashHeader from "@/components/dashboard/DashHeader";
import { toast, toastError } from "@/components/ui/toast";
import { useAccess } from "@/lib/useAccess";
import { addDays, fmtInt } from "@/lib/seo";
import {
  FORM_PARAMS, LEAD_EVENT, SITE_RANGES, SITE_URL, channelName, conv, customDim, fmtDur, fmtPct, siteDeviceName, siteEndDay,
  type SiteReport, type SiteRow,
} from "@/lib/site";
import { DataList, DeltaNum, MetricCard, card, type Col } from "@/components/seo/SeoParts";
import ClarityBlock from "@/components/site/ClarityBlock";

const RANGES = SITE_RANGES;
const fmtDay = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const chip = (on: boolean) =>
  `px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${on ? "bg-[var(--accent)] text-black" : "text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/[0.04]"}`;
const group = "flex items-center gap-0.5 p-0.5 rounded-xl border border-[var(--border)] bg-[var(--surface)]";
const selectCls = "h-[34px] bg-[var(--surface)] border border-[var(--border)] rounded-xl px-2.5 text-xs text-[var(--text)] outline-none focus:border-[var(--accent)] cursor-pointer";
const DOMAIN = SITE_URL.replace(/^https?:\/\/(www\.)?/, "");

// Sessions / leads / conversion columns for a slice table
function sliceCols(): Col<SiteRow>[] {
  return [
    { label: "Сесії", right: true, cell: (r) => <span className="text-[var(--text)]">{fmtInt(r.sessions)}</span> },
    { label: "Заявки", right: true, cell: (r) => (r.leads ? <span className="text-[var(--text)]">{fmtInt(r.leads)}</span> : "—") },
    { label: "Конв.", right: true, hint: "Заявки ÷ сесії", cell: (r) => (r.leads ? fmtPct(conv(r.leads, r.sessions)) : "—") },
  ];
}
const pathCell = (p: string) => (p === "(not set)" ? <span className="text-[var(--text-dim)]">не визначено</span>
  : <a href={`${SITE_URL}${p}`} target="_blank" rel="noreferrer" className="hover:text-[var(--accent)]" title={p}>{p}</a>);

// «Дашборд → Сайт»: Google Analytics 4 сайту alphadigitalua.com + ліди CRM з сайту за той самий період.
export default function SitePage() {
  const qc = useQueryClient();
  const { access } = useAccess();
  const end = siteEndDay();
  const [rangeKey, setRangeKey] = useState("28");
  const [custom, setCustom] = useState({ from: addDays(end, -27), to: end });
  const [syncing, setSyncing] = useState(false);
  const range = rangeKey === "custom" ? custom : { from: RANGES.find((r) => r.key === rangeKey)!.from(end), to: end };

  const report = useQuery({
    queryKey: ["site-report", range.from, range.to],
    queryFn: async (): Promise<SiteReport> => {
      const res = await fetch(`/api/site?from=${range.from}&to=${range.to}`);
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
    placeholderData: (prev) => prev,
  });
  const r = report.data;
  const st = r?.status;
  const noKey = st && (st.key.state !== "ok" || !st.propertyId);
  const noData = st && !st.dataTo;

  async function sync() {
    setSyncing(true);
    // GA4 and Clarity in parallel; Clarity asks Microsoft at most once a day — repeated presses are skipped on the server
    const ga4 = noKey ? null : (async () => {
      try {
        const res = await fetch("/api/site/sync", { method: "POST" });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j.ok) throw new Error(j.error ?? "Не вдалося оновити");
        toast({ kind: "success", title: "Google Analytics оновлено", text: j.historyDone ? "Історія за 16 місяців завантажена" : "Частину історії завантажено — натисни ще раз або дочекайся щоденного оновлення" });
      } catch (e) {
        toastError(e instanceof Error ? e.message : "Помилка");
      }
    })();
    const clarity = (async () => {
      try {
        const res = await fetch("/api/site/clarity/sync", { method: "POST" });
        const j = await res.json().catch(() => ({}));
        if (res.status === 400) return; // CLARITY_TOKEN not set — the block says so
        if (!res.ok || !j.ok) throw new Error(j.error ?? "Clarity: не вдалося оновити");
        if (!j.skipped) toast({ kind: "success", title: "Clarity оновлено", text: `Поведінка за останню добу: ${j.rows ?? 0} сторінок × пристроїв` });
      } catch (e) {
        toastError(e instanceof Error ? e.message : "Clarity: помилка");
      }
    })();
    await Promise.all([ga4, clarity]);
    qc.invalidateQueries({ queryKey: ["site-report"] });
    qc.invalidateQueries({ queryKey: ["site-clarity"] });
    setSyncing(false);
  }

  const missingDims = st ? FORM_PARAMS.filter((p) => !st.customDims.includes(customDim(p))) : [];
  const cols = sliceCols();
  const engaged = r ? conv(r.cur.engagedSessions, r.cur.sessions) : 0;

  return (
    <div className="p-3 sm:p-6 space-y-4">
      <DashHeader tab="site" right={access?.owner && (
        <button onClick={sync} disabled={syncing}
          className="h-[38px] flex items-center gap-1.5 px-3.5 rounded-xl text-sm font-semibold text-black cursor-pointer hover:brightness-110 transition-[filter] disabled:opacity-50" style={{ background: "var(--accent)" }}
          title="Підтягнути свіжі дні з Google Analytics (і дозавантажити історію до 16 міс.) та поведінку з Clarity (раз на добу)">
          <RefreshCw size={14} className={syncing ? "animate-spin" : ""} /> Оновити
        </button>
      )} />

      <p className="text-xs text-[var(--text-muted)] -mt-2">
        {DOMAIN} · Google Analytics 4
        {st?.dataTo && <> · дані {fmtDay(st.dataFrom!)} – {fmtDay(st.dataTo)}</>}
        {st && st.dataTo && !st.historyDone && st.cursor && <> · історія завантажена від {fmtDay(st.cursor)}</>}
      </p>

      {noKey && <Banner title="Google Analytics не підключено">
        {st?.key.state !== "ok"
          ? <>Потрібен ключ службового акаунта Google: локально — <code>GSC_SA_FILE</code> у <code>.env.local</code>, на Vercel — <code>GSC_SA_KEY</code> (JSON у base64).{st?.key.state === "bad_file" && <> Помилка ключа: {st.key.reason}.</>}</>
          : <>Вкажи ID ресурсу GA4 у змінній <code>GA4_PROPERTY_ID</code> (Google Analytics → Адміністратор → Налаштування ресурсу → «ID ресурсу»).</>}
        {" "}Службовому акаунту потрібен доступ «Глядач» до ресурсу (Адміністратор → Керування доступом до ресурсу).
      </Banner>}
      {!noKey && st?.lastError && <Banner title="Google Analytics повернув помилку">
        {st.lastError}
        {st.key.email && <> Email службового акаунта: <b className="text-[var(--text)] break-all">{st.key.email}</b>.</>}
      </Banner>}
      {!noKey && noData && !st?.lastError && <Banner title="Даних ще немає" tone="info">
        Додай службовий акаунт {st?.key.email ? <b className="text-[var(--text)] break-all">{st.key.email}</b> : "CRM"} у ресурс GA4 з роллю «Глядач» (Адміністратор → Керування доступом до ресурсу) і натисни «Оновити». Далі дані оновлюються щодня самі.
      </Banner>}

      {/* period */}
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
      </div>
      <p className="text-[11px] text-[var(--text-dim)] -mt-1">
        {fmtDay(range.from)} – {fmtDay(range.to)}{r && <> · порівняння з {fmtDay(r.prevRange.from)} – {fmtDay(r.prevRange.to)}</>}
      </p>

      <div className={`grid grid-cols-2 lg:grid-cols-4 gap-2.5 transition-opacity ${report.isFetching ? "opacity-70" : ""}`}>
        <MetricCard label="Сесії" color="#4285F4" value={r ? fmtInt(r.cur.sessions) : "—"} cur={r?.cur.sessions ?? null} prev={r?.prev.sessions ?? null} kind="count" />
        <MetricCard label="Користувачі" color="#a78bfa" value={r ? fmtInt(r.cur.users) : "—"} cur={r?.cur.users ?? null} prev={r?.prev.users ?? null} kind="count"
          hint={r?.exact ? "Унікальні користувачі за період — як у GA4" : "Свій період: сума користувачів по днях (хто заходив у різні дні, рахується кожного дня), тому більше, ніж у GA4"} />
        <MetricCard label="Заявки з сайту" color="#22c55e" value={r ? fmtInt(r.cur.leads) : "—"} cur={r?.cur.leads ?? null} prev={r?.prev.leads ?? null} kind="count"
          hint={`Події ${LEAD_EVENT} у GA4 (успішно надіслана форма)`} />
        <MetricCard label="Конверсія" color="#f59e0b" value={r ? fmtPct(conv(r.cur.leads, r.cur.sessions)) : "—"}
          cur={r ? conv(r.cur.leads, r.cur.sessions) : null} prev={r ? conv(r.prev.leads, r.prev.sessions) : null} kind="ctr" hint="Заявки ÷ сесії" />
      </div>

      {r && (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3">
          <section className={`${card} p-3 sm:p-4 grid grid-cols-3 gap-3 content-center`}>
            <Mini label="Нові користувачі" value={fmtInt(r.cur.newUsers)}><DeltaNum cur={r.cur.newUsers} prev={r.prev.newUsers} kind="count" small /></Mini>
            <Mini label="Залучені сесії" value={fmtInt(r.cur.engagedSessions)} sub={`${fmtPct(engaged)} сесій`}><DeltaNum cur={r.cur.engagedSessions} prev={r.prev.engagedSessions} kind="count" small /></Mini>
            <Mini label="Сер. тривалість" value={fmtDur(r.cur.sessions ? r.cur.durationSec / r.cur.sessions : 0)} sub="хв:с на сесію">
              <DeltaNum cur={r.cur.sessions ? r.cur.durationSec / r.cur.sessions : null} prev={r.prev.sessions ? r.prev.durationSec / r.prev.sessions : null} kind="count" small />
            </Mini>
          </section>
          <CrmCompare r={r} />
        </div>
      )}

      {r && <SiteChart days={r.days} />}

      <ClarityBlock from={range.from} to={range.to} />

      {r && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          <DataList title="Канали" rows={r.channels} keyOf={(x) => x.key} first={10}
            cols={[{ label: "Канал", cell: (x: SiteRow) => <span title={x.key}>{channelName(x.key)}</span> }, ...cols]} />
          <DataList title="Джерела" rows={r.sources} keyOf={(x) => x.key} first={10} hint="Джерело / канал (sessionSourceMedium)"
            cols={[{ label: "Джерело / канал", cell: (x: SiteRow) => <span title={x.key}>{x.key}</span> }, ...cols]} />
          <DataList title="Сторінки входу" rows={r.landings} keyOf={(x) => x.key} first={10} hint="Перша сторінка сесії, без параметрів (?content=, fbclid… прибрано)"
            cols={[{ label: "Сторінка", cell: (x: SiteRow) => pathCell(x.key) }, ...cols]} />
          <DataList title="Пристрої" rows={r.devices} keyOf={(x) => x.key}
            cols={[{ label: "Пристрій", cell: (x: SiteRow) => siteDeviceName(x.key) }, ...cols]} />
          <DataList title="Події" rows={r.events} keyOf={(x) => x.key} first={12}
            hint={"Усі події сайту з GA4 — нові (phone_click, telegram_click…) з’являються тут самі"}
            cols={[
              { label: "Подія", cell: (x) => <span className={x.key === LEAD_EVENT ? "text-[#4ade80]" : ""} title={x.key}>{x.key}</span> },
              { label: "Кількість", right: true, cell: (x) => <span className="inline-flex flex-col items-end leading-tight"><span className="text-[var(--text)]">{fmtInt(x.count)}</span><DeltaNum cur={x.count} prev={x.prev} kind="count" small /></span> },
              { label: "Користувачі", right: true, hint: "Сума по днях", cell: (x) => fmtInt(x.users) },
            ]} />
          <section className="space-y-2">
            <DataList title="Форми" rows={r.forms} keyOf={(x) => `${x.form}|${x.page}`} first={10}
              hint="Заявки success_send_form по формі й сторінці; конверсія = заявки ÷ сесії, в яких була ця сторінка"
              empty="Заявок за період немає"
              cols={[
                { label: "Форма · сторінка", cell: (x) => <span className="inline-flex items-baseline gap-1.5 min-w-0"><span className="text-[var(--text)]">{x.form || "—"}</span><span className="text-[var(--text-dim)]">·</span>{pathCell(x.page)}</span> },
                { label: "Заявки", right: true, cell: (x) => <span className="text-[var(--text)]">{fmtInt(x.count)}</span> },
                { label: "Сесії стор.", right: true, cell: (x) => (x.sessions ? fmtInt(x.sessions) : "—") },
                { label: "Конв.", right: true, cell: (x) => (x.sessions ? fmtPct(conv(x.count, x.sessions)) : "—") },
              ]} />
            {missingDims.length > 0 && st?.dataTo && (
              <p className="text-[11px] text-[var(--text-dim)] px-1">
                Параметри заявки ({missingDims.join(", ")}) ще не зареєстровані в GA4 як спеціальні параметри — тому форма показана як «—», а сторінка береться з адреси. Після реєстрації в GA4 дані з’являться з дня реєстрації.
              </p>
            )}
            {r.formParams.length > 0 && (
              <DataList title="Параметри заявок" rows={r.formParams} keyOf={(x) => `${x.param}|${x.key}`}
                cols={[
                  { label: "Параметр", cell: (x) => <span><span className="text-[var(--text-dim)]">{x.param}: </span>{x.key}</span> },
                  { label: "Заявки", right: true, cell: (x) => fmtInt(x.count) },
                ]} />
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Mini({ label, value, sub, children }: { label: string; value: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] truncate">{label}</div>
      <div className="mt-1 text-lg font-bold tabular-nums text-[var(--text)]">{value}</div>
      <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-[var(--text-dim)]">{children}{sub && <span>{sub}</span>}</div>
    </div>
  );
}

// «Заявок у GA4» vs «лідів у CRM» (джерела «Сайт» і «Контекст») за той самий період
function CrmCompare({ r }: { r: SiteReport }) {
  const diff = r.crm.cur - r.cur.leads;
  return (
    <section className={`${card} p-3 sm:p-4`}>
      <h2 className="text-sm font-semibold text-[var(--text)]">Звірка з CRM</h2>
      <div className="mt-2 grid grid-cols-2 gap-3">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Заявок у GA4</div>
          <div className="mt-1 text-lg font-bold tabular-nums text-[var(--text)]">{fmtInt(r.cur.leads)}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Лідів у CRM</div>
          <div className="mt-1 text-lg font-bold tabular-nums text-[var(--text)]">{fmtInt(r.crm.cur)}</div>
          <DeltaNum cur={r.crm.cur} prev={r.crm.prev} kind="count" small />
        </div>
      </div>
      <p className="mt-2 text-[11px] text-[var(--text-dim)]">
        Ліди з джерелом {r.crm.bySource.length ? r.crm.bySource.map((s) => `«${s.key}» ${s.count}`).join(", ") : "«Сайт» / «Контекст» — 0"}.
        {" "}{diff === 0 ? "Збігається." : diff > 0 ? `У CRM на ${diff} більше (ліди, внесені вручну або з інших форм).` : `У CRM на ${-diff} менше — частина заявок не дійшла в CRM або має інше джерело.`}
      </p>
    </section>
  );
}

type ChartMetric = "sessions" | "users" | "leads" | "conv";
const CHART: { key: ChartMetric; label: string; color: string }[] = [
  { key: "sessions", label: "Сесії", color: "#4285F4" },
  { key: "users", label: "Користувачі", color: "#a78bfa" },
  { key: "leads", label: "Заявки vs CRM", color: "#22c55e" },
  { key: "conv", label: "Конверсія", color: "#f59e0b" },
];
function SiteChart({ days }: { days: SiteReport["days"] }) {
  const [m, setM] = useState<ChartMetric>("sessions");
  const meta = CHART.find((x) => x.key === m)!;
  const data = days.map((d) => ({ date: d.date, v: m === "conv" ? (d.sessions ? d.leads / d.sessions : null) : m === "leads" ? d.leads : d[m], crm: d.crmLeads }));
  const fmt = (v: number | null) => (v == null ? "—" : m === "conv" ? fmtPct(v) : fmtInt(v));
  return (
    <section className={`${card} p-3 sm:p-4`}>
      <div className="flex flex-wrap items-center gap-1 mb-3">
        <h2 className="text-sm font-semibold text-[var(--text)] mr-auto">По днях</h2>
        {CHART.map((x) => (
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
            <YAxis tick={{ fill: "#777", fontSize: 10 }} axisLine={false} tickLine={false} allowDecimals={m === "conv"} domain={[0, "auto"]}
              tickFormatter={(v: number) => (m === "conv" ? `${Math.round(v * 1000) / 10}%` : String(v))} />
            <Tooltip
              contentStyle={{ background: "#121215", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 10, fontSize: 12 }}
              labelStyle={{ color: "#aaa" }}
              labelFormatter={(d) => fmtDay(String(d))}
              formatter={(v, name) => [fmt(v == null ? null : Number(v)), name === "crm" ? "Ліди CRM" : m === "leads" ? "Заявки GA4" : meta.label]} />
            {m === "leads" && <Legend formatter={(v) => (v === "crm" ? "Ліди CRM (Сайт / Контекст)" : "Заявки GA4")} wrapperStyle={{ fontSize: 11 }} />}
            <Line type="monotone" dataKey="v" stroke={meta.color} strokeWidth={2} dot={false} isAnimationActive={false} />
            {m === "leads" && <Line type="monotone" dataKey="crm" stroke="#f472b6" strokeWidth={2} strokeDasharray="4 3" dot={false} isAnimationActive={false} />}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

function Banner({ title, children, tone = "warn" }: { title: string; children: React.ReactNode; tone?: "warn" | "info" }) {
  const c = tone === "warn" ? "#f59e0b" : "#38bdf8";
  return (
    <div className={`${card} p-3 flex gap-2.5 text-xs text-[var(--text-muted)]`} style={{ borderColor: `${c}55`, background: `${c}0d` }}>
      <AlertTriangle size={15} className="shrink-0 mt-0.5" style={{ color: c }} />
      <div className="min-w-0"><div className="text-sm font-semibold text-[var(--text)] mb-0.5">{title}</div>{children}</div>
    </div>
  );
}
