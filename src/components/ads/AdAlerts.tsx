"use client";

// «Що горить» — the block on top of «Реклама»: the same items the daily Telegram message is built from + the thresholds.
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellOff, CheckCircle2, CircleAlert, Eraser, Flame, Inbox, Info, Loader2, Send, Settings, TriangleAlert } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { toast, toastError } from "@/components/ui/toast";
import { ALERT_RULES, DEFAULT_THRESHOLDS, type AlertItem, type AlertSettings, type RuleId, type Thresholds, type Tone } from "@/lib/adAlerts";

interface AlertsResponse {
  at: string; items: AlertItem[]; settings: AlertSettings;
  telegram: { configured: boolean; sentDay: string | null; status: string | null; error: string | null };
}
const KEY = ["ad-alerts"];
const card = "rounded-2xl border border-[var(--border)] bg-[var(--surface)]";
const field = "w-full px-2.5 py-1.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-sm tabular-nums outline-none focus:border-[var(--accent)] transition-colors";

const TONE: Record<Tone, { color: string; Icon: typeof Flame; label: string }> = {
  red: { color: "#f87171", Icon: CircleAlert, label: "Горить" },
  amber: { color: "#fbbf24", Icon: TriangleAlert, label: "Увага" },
  clean: { color: "#38bdf8", Icon: Eraser, label: "Мінусація" },
  stale: { color: "#94a3b8", Icon: Inbox, label: "Дані" },
  info: { color: "#a78bfa", Icon: Info, label: "Інфо" },
};

const FIELDS: { key: Exclude<keyof Thresholds, "manualTools">; label: string; unit: string; rule: string }[] = [
  { key: "gCampSpend3d", label: "Кампанія за 3 дні, витрати від", unit: "₴", rule: "1" },
  { key: "gDaySpend", label: "Учора витрати більше за (і 0 конверсій)", unit: "₴", rule: "2" },
  { key: "gKeySpend7d", label: "Ключ за 7 днів, витрати від", unit: "₴", rule: "3" },
  { key: "gTermSpend30d", label: "Запит за 30 днів, витрати від", unit: "₴", rule: "4" },
  { key: "fbCampSpend3dUsd", label: "Meta: кампанія за 3 дні без лідів, від", unit: "$", rule: "7" },
  { key: "fbCostPerTargetUsd", label: "Meta: ціна цільового за 7 днів більше за", unit: "$", rule: "7" },
  { key: "fbGapHours", label: "Лід FB без CRM понад", unit: "год", rule: "8" },
  { key: "unprocHours", label: "Лід без контакту понад", unit: "год", rule: "9" },
  { key: "unprocMaxDays", label: "…не старші за", unit: "днів", rule: "9" },
  { key: "staleDays", label: "Аркуш не оновлювався понад", unit: "днів", rule: "10" },
  { key: "topN", label: "Скільки показувати в списках «топ»", unit: "шт", rule: "3, 4" },
];

function SettingsModal({ settings, onClose }: { settings: AlertSettings; onClose: () => void }) {
  const qc = useQueryClient();
  const [t, setT] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map((f) => [f.key, String(settings.thresholds[f.key])])));
  const [tools, setTools] = useState(settings.thresholds.manualTools.join(", "));
  const [off, setOff] = useState<RuleId[]>(settings.off);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/ads/alerts", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ thresholds: { ...t, manualTools: tools.split(/[\s,;]+/).filter(Boolean) }, off }),
      });
      if (!res.ok) throw new Error(String(res.status));
      toast({ kind: "success", title: "Пороги збережено", text: "Блок і Telegram рахуються за новими" });
      await qc.invalidateQueries({ queryKey: KEY });
      onClose();
    } catch {
      toastError("Не вдалося зберегти пороги");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Що горить — пороги" size="lg">
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">
          {FIELDS.map((f) => (
            <label key={f.key} className="block">
              <span className="block text-[11px] text-[var(--text-muted)] mb-1">{f.label} <span className="text-[var(--text-dim)]">· правило {f.rule}</span></span>
              <div className="flex items-center gap-1.5">
                <input className={field} inputMode="decimal" value={t[f.key]} onChange={(e) => setT({ ...t, [f.key]: e.target.value })} />
                <span className="text-xs text-[var(--text-dim)] w-8 shrink-0">{f.unit}</span>
              </div>
              <span className="block text-[10px] text-[var(--text-dim)] mt-0.5">за замовчуванням {DEFAULT_THRESHOLDS[f.key]}</span>
            </label>
          ))}
        </div>
        <label className="block">
          <span className="block text-[11px] text-[var(--text-muted)] mb-1">Правило 6: інструменти «вручну» (через кому; решта — «не вручну»)</span>
          <input className={field} value={tools} onChange={(e) => setTools(e.target.value)} />
        </label>
        <div>
          <span className="block text-[11px] uppercase tracking-wider text-[var(--text-dim)] mb-1.5">Правила</span>
          <div className="space-y-1">
            {ALERT_RULES.map((r) => (
              <label key={r.id} className="flex items-center gap-2 text-sm text-[var(--text)] cursor-pointer">
                <input type="checkbox" className="accent-[var(--accent)]" checked={!off.includes(r.id)}
                  onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== r.id) : [...off, r.id])} />
                <span className="text-[var(--text-dim)] tabular-nums w-4">{r.n}</span>{r.label}
              </label>
            ))}
          </div>
        </div>
        <div className="flex gap-2">
          <button onClick={() => { setT(Object.fromEntries(FIELDS.map((f) => [f.key, String(DEFAULT_THRESHOLDS[f.key])]))); setTools(DEFAULT_THRESHOLDS.manualTools.join(", ")); setOff([]); }}
            className="px-3 py-2 rounded-xl border border-[var(--border)] text-sm text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer">За замовчуванням</button>
          <button onClick={save} disabled={busy}
            className="ml-auto px-5 py-2 rounded-xl text-sm font-semibold text-black cursor-pointer disabled:opacity-60" style={{ background: "var(--accent)" }}>
            {busy ? "Зберігаю…" : "Зберегти"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export default function AdAlerts() {
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: KEY,
    queryFn: async (): Promise<AlertsResponse> => {
      const res = await fetch("/api/ads/alerts");
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const d = q.data;
  const urgent = d?.items.filter((i) => i.tone !== "info").length ?? 0;

  return (
    <div className={`${card} overflow-hidden`}>
      <div className="flex items-center gap-2 px-4 py-3 border-b border-[var(--border)]">
        <Flame size={16} style={{ color: urgent ? "#f87171" : "var(--text-dim)" }} />
        <h2 className="text-sm font-semibold text-[var(--text)]">Що горить</h2>
        {d && urgent > 0 && <span className="text-[11px] px-1.5 py-0.5 rounded bg-[#f87171]/15 text-[#f87171] tabular-nums">{urgent}</span>}
        <button onClick={() => setOpen(true)} disabled={!d} aria-label="Пороги" title="Пороги й правила"
          className="ml-auto p-1.5 rounded-lg text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-white/5 cursor-pointer disabled:opacity-40"><Settings size={15} /></button>
      </div>

      <div className="px-4 py-3">
        {q.isLoading && <div className="flex items-center gap-2 text-sm text-[var(--text-dim)]"><Loader2 size={14} className="animate-spin" /> Рахую…</div>}
        {q.isError && <div className="text-sm text-[#f87171]">Не вдалося порахувати «Що горить»</div>}
        {d && !d.items.length && <div className="flex items-center gap-2 text-sm text-[var(--text-muted)]"><CheckCircle2 size={15} className="text-[#4ade80]" /> Нічого не горить</div>}
        {d && d.items.length > 0 && (
          <ul className="space-y-2.5">
            {d.items.map((i) => {
              const tn = TONE[i.tone];
              return (
                <li key={i.id} className={`flex gap-2.5 ${i.tone === "info" ? "opacity-70" : ""}`}>
                  <tn.Icon size={15} className="mt-0.5 shrink-0" style={{ color: tn.color }} aria-label={tn.label} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-[var(--text)]">
                      {i.href ? <Link href={i.href} className="hover:text-[var(--accent)] transition-colors">{i.title}</Link> : i.title}
                    </div>
                    {i.lines.length > 0 && (
                      <ul className="mt-0.5 space-y-0.5">
                        {i.lines.map((l, k) => (
                          <li key={k} className="text-xs text-[var(--text-muted)] break-words">
                            {l.href ? <Link href={l.href} className="hover:text-[var(--accent)] transition-colors">{l.text}</Link> : l.text}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {d && (
        <div className="px-4 py-2 border-t border-[var(--border)] flex items-center gap-1.5 text-[11px] text-[var(--text-dim)]">
          {d.telegram.configured
            ? <><Send size={12} />{d.telegram.sentDay ? `Telegram: останнє повідомлення ${d.telegram.sentDay.slice(8)}.${d.telegram.sentDay.slice(5, 7)}` : "Telegram: ще не надсилалось"}{d.telegram.error && <span className="text-[#f87171]"> · {d.telegram.error}</span>}</>
            : <><BellOff size={12} className="text-[#fbbf24]" /><span className="text-[#fbbf24]">Telegram не налаштовано</span> — додай ALERT_BOT_TOKEN і ALERT_CHAT_ID у змінні середовища</>}
        </div>
      )}
      {open && d && <SettingsModal settings={d.settings} onClose={() => setOpen(false)} />}
    </div>
  );
}
