"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { fmtInt } from "@/lib/seo";
import { SITE_URL, fmtDur } from "@/lib/site";
import { LOW_SCROLL, PROBLEM_LABEL, clarityDeviceName, clarityHeatmapsUrl, type ClarityPage, type ClarityReport } from "@/lib/clarity";
import { DataList, card, type Col } from "@/components/seo/SeoParts";

const fmtDay = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const fmtAt = (iso: string) => new Intl.DateTimeFormat("uk-UA", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
// 29.9% must not read as «30%» next to the «< 30%» signal
const pct = (v: number | null) => (v == null ? "—" : v < LOW_SCROLL && Math.round(v) >= LOW_SCROLL ? `${v.toFixed(1).replace(".", ",")}%` : `${Math.round(v)}%`);
const sec = (v: number | null) => (v == null ? "—" : fmtDur(v));
const RED = "#f87171";
const chip = (on: boolean) =>
  `px-2.5 py-1 rounded-lg text-xs cursor-pointer transition-colors whitespace-nowrap ${on ? "bg-[var(--accent)] text-black font-semibold" : "text-[var(--text-muted)] hover:text-[var(--text)] bg-white/[0.03]"}`;

// «Поведінка (Clarity)» у вкладці «Сайт»: сторінки × сесії, доскрол, час, мертві / злі кліки + сигнал «проблема».
// Дані Clarity копляться в базі щодня з дня підключення (API віддає лише останні 1–3 дні).
export default function ClarityBlock({ from, to }: { from: string; to: string }) {
  const [device, setDevice] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["site-clarity", from, to, device],
    queryFn: async (): Promise<ClarityReport> => {
      const res = await fetch(`/api/site/clarity?from=${from}&to=${to}${device ? `&device=${encodeURIComponent(device)}` : ""}`);
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
    placeholderData: (prev) => prev,
  });
  const r = q.data;
  const st = r?.status;
  const problems = r?.pages.filter((p) => p.problems.length).length ?? 0;

  const flagged = (p: ClarityPage, k: ClarityPage["problems"][number], v: React.ReactNode) =>
    p.problems.includes(k) ? <span style={{ color: RED }} className="font-semibold">{v}</span> : v;
  const cols: Col<ClarityPage>[] = [
    {
      label: "Сторінка", cell: (p) => (
        <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
          {p.problems.length > 0 && (
            <span title={`Проблема: ${p.problems.map((x) => PROBLEM_LABEL[x]).join(", ")}`} className="shrink-0 inline-flex items-center gap-1 px-1.5 py-px rounded-md text-[10px] font-semibold"
              style={{ color: RED, background: `${RED}1a` }}>
              <AlertTriangle size={10} /> проблема
            </span>
          )}
          <a href={`${SITE_URL}${p.url === "(not set)" ? "" : p.url}`} target="_blank" rel="noreferrer" className="truncate hover:text-[var(--accent)]" title={p.url}>{p.url}</a>
        </span>
      ),
    },
    { label: "Сесії", right: true, cell: (p) => <span className="text-[var(--text)]">{fmtInt(p.sessions)}</span> },
    { label: "Доскрол", right: true, hint: `Середня глибина скролу сторінки; < ${LOW_SCROLL}% — більшість не бачить низ сторінки`, cell: (p) => flagged(p, "scroll", pct(p.scrollDepth)) },
    { label: "Час", right: true, hint: "Середній час залученості (активний) на сесію, хв:с", cell: (p) => <span title={p.totalTimeSec != null ? `Загальний час: ${sec(p.totalTimeSec)}` : undefined}>{sec(p.activeTimeSec)}</span> },
    { label: "Мертві", right: true, hint: "Мертві кліки — клік без реакції сторінки", cell: (p) => flagged(p, "dead", p.deadClicks ? fmtInt(p.deadClicks) : "—") },
    { label: "Злі", right: true, hint: "Злі кліки — кілька швидких кліків в одне місце", cell: (p) => flagged(p, "rage", p.rageClicks ? fmtInt(p.rageClicks) : "—") },
  ];

  return (
    <section className={`${card} p-3 sm:p-4 space-y-3 transition-opacity ${q.isFetching ? "opacity-80" : ""}`}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
        <div className="min-w-0 mr-auto">
          <h2 className="text-sm font-semibold text-[var(--text)]">Поведінка (Clarity)</h2>
          <p className="text-[11px] text-[var(--text-dim)]">
            {st?.since ? <>історія з дати підключення — {fmtDay(st.since)}</> : "історія з дати підключення"}
            {st?.last && <> · оновлено {fmtAt(st.last.at)}{st.usedToday && " (наступне — завтра, ліміт 1 запит на добу)"}</>}
          </p>
        </div>
        <a href={clarityHeatmapsUrl(st?.projectId ?? null)} target="_blank" rel="noreferrer"
          className="inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-lg text-xs text-[var(--text-muted)] hover:text-[var(--text)] border border-[var(--border)] hover:border-[var(--accent)] transition-colors whitespace-nowrap">
          <ExternalLink size={12} /> Відкрити теплову карту в Clarity
        </a>
      </div>

      {st && !st.token && <Note>Clarity не підключено: потрібна змінна <code>CLARITY_TOKEN</code> (Clarity → Settings → Data Export → Generate new API token).</Note>}
      {st?.last && !st.last.ok && <Note warn>Останній запит до Clarity ({fmtAt(st.last.at)}) не вдався: {st.last.error ?? "невідома помилка"}. Наступна спроба — з щоденним оновленням.</Note>}
      {st?.token && !st.since && !(st.last && !st.last.ok) && (
        <Note>Даних ще немає. Clarity віддає лише останню добу, тож CRM забирає її раз на добу (вночі або кнопкою «Оновити») і копить історію сама.</Note>
      )}

      {r && st?.since && (
        <>
          {r.devices.length > 1 && (
            <div className="flex flex-wrap items-center gap-1">
              <button onClick={() => setDevice(null)} className={chip(device == null)}>Усі пристрої</button>
              {r.devices.map((d) => (
                <button key={d.key} onClick={() => setDevice(d.key)} className={chip(device === d.key)}>
                  {clarityDeviceName(d.key)} <span className="opacity-60 tabular-nums">{fmtInt(d.sessions)}</span>
                </button>
              ))}
            </div>
          )}
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
            <Mini label="Сесії" value={fmtInt(r.total.sessions)} />
            <Mini label="Доскрол" value={pct(r.total.scrollDepth)} hint="Середня глибина скролу" />
            <Mini label="Час" value={sec(r.total.activeTimeSec)} hint="Середній активний час на сесію" />
            <Mini label="Мертві кліки" value={fmtInt(r.total.deadClicks)} />
            <Mini label="Злі кліки" value={fmtInt(r.total.rageClicks)} />
            <Mini label="Повернення" value={fmtInt(r.total.quickbacks)} hint="Швидкі повернення: пішов зі сторінки й одразу повернувся" />
          </div>
          <DataList title="Сторінки" rows={r.pages} keyOf={(p) => p.url} first={10}
            hint={`«Проблема»: злі або мертві кліки на сесію вище медіани сторінок, або доскрол < ${LOW_SCROLL}%`}
            empty="За цей період даних Clarity немає" cols={cols} />
          {problems > 0 && (
            <p className="text-[11px] text-[var(--text-dim)] px-1">
              Сторінок із сигналом «проблема»: <span style={{ color: RED }}>{problems}</span>. Медіана на сесію: мертві {r.medians.deadRate.toFixed(3)}, злі {r.medians.rageRate.toFixed(3)}.
              {" "}Подивись записи й теплову карту цих сторінок у Clarity.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Mini({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0" title={hint}>
      <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] truncate">{label}</div>
      <div className="mt-0.5 text-base font-bold tabular-nums text-[var(--text)]">{value}</div>
    </div>
  );
}

function Note({ children, warn }: { children: React.ReactNode; warn?: boolean }) {
  const c = warn ? "#f59e0b" : "#38bdf8";
  return (
    <div className="rounded-xl border p-2.5 flex gap-2 text-xs text-[var(--text-muted)]" style={{ borderColor: `${c}55`, background: `${c}0d` }}>
      <AlertTriangle size={14} className="shrink-0 mt-0.5" style={{ color: c }} />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
