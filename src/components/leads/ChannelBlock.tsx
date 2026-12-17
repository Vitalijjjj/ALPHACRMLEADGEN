"use client";

import { useState } from "react";
import { Compass, Pencil } from "lucide-react";
import { CAMPAIGN_TYPES, CERTAINTY, CHANNELS, UNKNOWN_TYPE, type Certainty } from "@/lib/leadChannel";
import type { OriginView } from "@/lib/leadOrigin";

export type LeadChannelView = {
  channel: string; campaignType: string; campaign?: string; keyword?: string; landing?: string; device?: string; city?: string;
  sourceMedium?: string; domain?: string; certainty: string; labels?: string[]; manual?: boolean;
  mismatch?: string | null; // marks and «Джерело» disagree: the source value
  repeat?: string | null; // a repeat inquiry has other marks: its channel («повторно: …»)
};

const TONE: Record<string, string> = {
  exact: "text-emerald-300 border-emerald-400/30 bg-emerald-400/10",
  labels: "text-sky-300 border-sky-400/30 bg-sky-400/10",
  estimate: "text-amber-300 border-amber-400/30 bg-amber-400/10",
  source: "text-teal-200 border-teal-300/30 bg-teal-300/10",
  manual: "text-violet-300 border-violet-400/30 bg-violet-400/10",
  pending: "text-[var(--text-muted)] border-white/10 bg-white/[0.04]",
  unknown: "text-[var(--text-dim)] border-white/10 bg-white/[0.03]",
};

export function CertaintyChip({ certainty }: { certainty: string }) {
  return (
    <span className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap ${TONE[certainty] ?? TONE.unknown}`}>
      {CERTAINTY[certainty as Certainty] ?? certainty}
    </span>
  );
}

/** small «≠ Джерело» mark: the channel is by marks, the lead's «Джерело» says another one */
export function MismatchMark({ source }: { source?: string | null }) {
  if (!source) return null;
  return (
    <span title={`Мітки не збігаються з джерелом «${source}»: канал показано за мітками`}
      className="inline-flex items-center px-1 py-0.5 rounded border border-amber-400/30 text-[10px] leading-none text-amber-300 whitespace-nowrap">≠ {source}</span>
  );
}

/** «Google Ads · Search» / «Органіка / реферал · google.com» */
export const channelTitle = (c: Pick<LeadChannelView, "channel" | "campaignType" | "domain">) =>
  [c.channel, c.campaignType || c.domain].filter(Boolean).join(" · ");

const sel = "px-2 py-1 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-sm text-[var(--text)] outline-none focus:border-[var(--accent)] [color-scheme:dark]";

// «Звідки» in the lead card: channel, campaign type, campaign, keyword, landing, device, city, certainty, marks.
// A manager can set the channel by hand — the automatic recount never overwrites it.
export default function ChannelBlock({ value, origin, canEdit, onSet, source, sources, onSource }: {
  value: LeadChannelView | null; origin?: OriginView | null; canEdit: boolean; onSet: (channel: string, campaignType?: string) => void;
  // «Джерело» (reports / CPL) is not a separate card field any more: it is set here, in the «Звідки» editor (e.g. Instagram, Партнер)
  source?: string; sources?: string[]; onSource?: (source: string) => void;
}) {
  const [edit, setEdit] = useState(false);
  const [ch, setCh] = useState(value?.channel ?? "");
  const [type, setType] = useState(value?.campaignType ?? "");
  // everything found (utm, gclid, keyword, landing, request page, form, device, city, scroll …) — the server builds it (leadOrigin.ts)
  const rows: [string, string | undefined][] = origin ? [...origin.rows.filter(([k]) => k !== "Канал"), ["Як знайдено", origin.how]] : value ? [
    ["Кампанія", value.campaign], ["Ключове слово", value.keyword], ["Лендинг", value.landing], ["Пристрій", value.device],
    ["Місто", value.city], ["Джерело / канал", value.sourceMedium], ["Мітки", value.labels?.join(", ")],
  ] : [];
  if (value?.repeat) rows.unshift(["Повторно", value.repeat]);
  if (value?.labels?.includes("повторне звернення")) rows.unshift(["Канал взято", "з повторного звернення (у самого ліда міток немає)"]);

  return (
    <section className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-2.5" aria-label="Звідки лід">
      <div className="flex items-center gap-2 min-w-0">
        <Compass size={13} className="text-[var(--text-dim)] shrink-0" />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] shrink-0">Звідки</span>
        <span className="text-sm text-[var(--text)] truncate">{value ? channelTitle(value) : "—"}</span>
        {value && <CertaintyChip certainty={value.certainty} />}
        {value && <MismatchMark source={value.mismatch} />}
        {canEdit && !edit && (
          <button onClick={() => { setCh(value?.channel ?? ""); setType(value?.campaignType ?? ""); setEdit(true); }}
            className="ml-auto p-1 rounded text-[var(--text-dim)] hover:text-[var(--text)] cursor-pointer" title="Вказати канал вручну" aria-label="Вказати канал вручну">
            <Pencil size={12} />
          </button>
        )}
      </div>
      {edit && (
        <div className="mt-2 pt-2 border-t border-white/[0.05] flex flex-wrap items-center gap-2">
          <select className={sel} value={ch} onChange={(e) => setCh(e.target.value)} aria-label="Канал">
            <option value="">Автоматично</option>
            {CHANNELS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          {ch === "Google Ads" && (
            <select className={sel} value={type} onChange={(e) => setType(e.target.value)} aria-label="Тип кампанії">
              {[...CAMPAIGN_TYPES, UNKNOWN_TYPE].map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          )}
          <button onClick={() => { onSet(ch, ch === "Google Ads" ? type || UNKNOWN_TYPE : undefined); setEdit(false); }}
            className="px-2.5 py-1 rounded-md bg-[var(--accent)] text-black text-xs font-medium cursor-pointer">Зберегти</button>
          <button onClick={() => setEdit(false)} className="px-2 py-1 text-xs text-[var(--text-muted)] cursor-pointer">Скасувати</button>
          {onSource && sources && (
            <label className="basis-full flex items-center gap-2 text-xs text-[var(--text-dim)]">
              Джерело для звітів
              <select className={sel} value={source ?? ""} onChange={(e) => onSource(e.target.value)} aria-label="Джерело для звітів">
                <option value="">—</option>
                {[...sources, ...(source && !sources.includes(source) ? [source] : [])].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <span className="text-[10px]">змінюється й саме, коли «Звідки» вказано вручну</span>
            </label>
          )}
        </div>
      )}
      {rows.some(([, v]) => v) && (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          {rows.filter(([, v]) => v).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-[var(--text-dim)] whitespace-nowrap">{k}</dt>
              <dd className="text-[var(--text)] break-all">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
