"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Pencil, Plus, Receipt } from "lucide-react";
import DashHeader from "@/components/dashboard/DashHeader";
import PeriodPicker, { type PeriodValue } from "@/components/finance/PeriodPicker";
import type { AdType } from "@/lib/adTypes";
import { TypeModal } from "@/components/ads/AdModals";
import { useAdsOverview } from "@/components/ads/adsData";
import { datesOf, thisMonth, usePaidSummary } from "@/components/ads/paidData";
import { Tile, card, money, num, price, roiLabel } from "@/components/ads/PaidParts";
import AdAlerts from "@/components/ads/AdAlerts";
import { ZERO_PAID, addPaid, afterAds, typeSlug } from "@/lib/paidTraffic";

// «Платний трафік»: every traffic type side by side — spend, leads, targeted, sales, what the clients brought net.
export default function PaidOverviewPage() {
  const [period, setPeriod] = useState<PeriodValue>(thisMonth);
  const { from, to } = datesOf(period);
  const q = usePaidSummary(from, to);
  const ov = useAdsOverview(from, to);
  const [typeModal, setTypeModal] = useState<{ type: AdType | null } | null>(null);
  const types = q.data?.types ?? [];
  const total = types.reduce((a, t) => addPaid(a, t.total), { ...ZERO_PAID });
  const after = afterAds(total);
  const untyped = (ov.data?.payments ?? []).filter((p) => !p.type && !/facebook|google/i.test(p.who ?? ""));
  const grid = "grid grid-cols-[minmax(160px,1.4fr)_repeat(8,minmax(88px,1fr))_36px] items-center gap-x-2";

  return (
    <div className="p-3 sm:p-6 space-y-4">
      <DashHeader tab="ads" right={<>
        <PeriodPicker value={period} onChange={setPeriod} startDay={1} align="right" />
        <button onClick={() => setTypeModal({ type: null })} className="h-[38px] flex items-center gap-1.5 px-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-sm text-[var(--text)] hover:border-white/20 cursor-pointer">
          <Plus size={15} /> Тип трафіку
        </button>
      </>} />

      <AdAlerts />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <Tile label="Витрачено" color="#f472b6" value={money(total.spend)} sub={`усі типи: ${types.map((t) => t.name).join(", ") || "—"}`} />
        <Tile label="Ліди · цільові" color="#38bdf8" value={`${num(total.leads)} · ${num(total.targeted)}`} sub={`ціна цільового ${price(total.spend, total.targeted)}`} />
        <Tile label="Продажі" color="#22c55e" value={num(total.won)} sub={`ціна продажу ${price(total.spend, total.won)}`} />
        <Tile label="Заробили чистими" color="#4ade80" value={money(after)} tone={after >= 0 ? "good" : "bad"} sub={`чистими з клієнтів ${money(total.net)} − реклама · ROI ${roiLabel(total)}`} />
      </div>

      {untyped.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-[#fbbf24]/40 bg-[#fbbf24]/[0.05] px-4 py-2.5 text-xs text-[var(--text-muted)]">
          <Receipt size={13} className="text-[#fbbf24]" />
          <span><b className="text-[#fbbf24] tabular-nums">{money(untyped.reduce((s, p) => s + p.uah, 0))}</b> реклами в кешфлоу без типу ({untyped.length}) — відкрий витрату і вибери кампанію, щоб порахувалось</span>
          <Link href="/pnl/cashflow" className="ml-auto flex items-center gap-1 text-[var(--text)] hover:text-[var(--accent)]">Кешфлоу <ArrowRight size={12} /></Link>
        </div>
      )}

      <div className={`${card} overflow-hidden`}>
        <div className="overflow-x-auto">
          <div className="min-w-[980px]">
            <div className={`${grid} px-4 py-2.5 text-[10px] uppercase tracking-wider text-[var(--text-dim)] border-b border-[var(--border)]`}>
              <span>Тип трафіку</span>
              {["Витрачено", "Ліди", "Ціна ліда", "Цільові", "Ціна цільового", "Продажі", "Чистими з клієнтів", "Після реклами"].map((h) => <span key={h} className="text-right">{h}</span>)}
              <span />
            </div>
            {!types.length && <div className="py-10 text-center text-sm text-[var(--text-muted)]">{q.isError ? "Не вдалося завантажити" : "Завантаження…"}</div>}
            {types.map((t) => {
              const m = t.total, a = afterAds(m);
              const type = ov.data?.settings.types.find((x) => x.name === t.name) ?? null;
              return (
                <Link key={t.name} href={`/ads/${typeSlug(t.name)}`} className={`${grid} group px-4 py-3 border-b border-white/[0.04] hover:bg-white/[0.025] transition-colors`}>
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: t.color }} />
                    <span className="text-sm font-semibold text-[var(--text)] truncate">{t.name}</span>
                    {t.alerts > 0 && <span className="text-[10px] px-1.5 rounded bg-[#fbbf24]/15 text-[#fbbf24]">{t.alerts} уваги</span>}
                  </span>
                  <span className="text-right text-sm tabular-nums text-[#f472b6]">{m.spend ? money(m.spend) : "—"}</span>
                  <span className="text-right text-sm tabular-nums text-[var(--text)]">{num(m.leads)}</span>
                  <span className="text-right text-sm tabular-nums text-[var(--accent)]">{price(m.spend, m.leads)}</span>
                  <span className="text-right text-sm tabular-nums text-[var(--text)]">{num(m.targeted)}</span>
                  <span className="text-right text-sm tabular-nums text-[#a78bfa]">{price(m.spend, m.targeted)}</span>
                  <span className="text-right text-sm tabular-nums text-[#4ade80]">{num(m.won)}</span>
                  <span className="text-right text-sm tabular-nums text-[var(--text)]">{m.net ? money(m.net) : "—"}</span>
                  <span className="text-right text-sm font-semibold tabular-nums" style={{ color: a > 0 ? "#4ade80" : a < 0 ? "#f87171" : "var(--text-dim)" }}>{m.spend || m.net ? money(a) : "—"}</span>
                  <span className="flex justify-end gap-1">
                    {type && <span role="button" tabIndex={0} title="Змінити тип" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setTypeModal({ type }); }} className="p-1 rounded text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-white/10"><Pencil size={12} /></span>}
                    <ArrowRight size={14} className="text-[var(--text-dim)] group-hover:text-[var(--accent)]" />
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      </div>
      <p className="text-[11px] text-[var(--text-dim)]">Відкрий тип, щоб побачити воронку, кампанії й оголошення («Продажі») та гроші з кожного клієнта («Окупність»).</p>

      {ov.data && typeModal && <TypeModal settings={ov.data.settings} type={typeModal.type} onClose={() => setTypeModal(null)} />}
    </div>
  );
}
