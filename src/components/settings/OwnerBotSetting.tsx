"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Save } from "lucide-react";
import { toast, toastError } from "@/components/ui/toast";
import type { OwnerBotSettings } from "@/lib/ownerBot";

const KEY = ["setting-owner-bot"];
type View = OwnerBotSettings & { env: { token: boolean; webhookSecret: boolean; cron: boolean } };
const inp = "px-2 py-1 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]";
const STAGE_NAMES: Record<string, string> = {
  NEW_LEAD: "Новий лід", QUALIFICATION: "Кваліфікація", QUALIFIED: "Цільовий / кваліфіковано", MISSED_CALL: "НДЗ", SCHEDULED_PROPOSAL: "Зустріч призначена",
  PROPOSAL: "КП", MEETING_DONE: "Зустріч проведена", PRE_AGREED: "Попередньо погоджено", INVOICE: "Інвойс",
};
const LANGS: Record<string, string> = { uk: "Українською", ru: "Російською", en: "Англійською", pl: "Польською" };

// Settings (owner): the owner's Telegram bot — switch, chat, time zone, workday, quiet hours, «Запушити», texts.
export default function OwnerBotSetting() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: async (): Promise<View> => { const r = await fetch("/api/settings/owner-bot"); if (!r.ok) throw new Error(String(r.status)); return r.json(); } });
  const [d, setD] = useState<OwnerBotSettings | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- local draft from the loaded settings
  useEffect(() => { if (q.data && !d) setD(q.data); }, [q.data, d]);
  if (!d || !q.data) return null;
  const env = q.data.env;
  const { env: _env, ...saved } = q.data;
  void _env;
  const dirty = JSON.stringify(d) !== JSON.stringify(saved);

  async function save(next = d!) {
    setBusy(true);
    try {
      const r = await fetch("/api/settings/owner-bot", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? String(r.status));
      setD(j); qc.setQueryData(KEY, { ...j, env });
      toast({ kind: "success", title: "Бот власника", text: "Збережено", duration: 1800 });
    } catch (e) { toastError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  return (
    <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-start gap-3">
        <Bot size={14} className="text-[var(--text-dim)] mt-0.5" />
        <div className="flex-1 min-w-[240px]">
          <div className="text-[13px] font-medium text-[var(--text)]">Бот власника в Telegram</div>
          <p className="text-xs text-[var(--text-muted)] mt-1 max-w-2xl">
            Новий лід, нагадування про зустрічі (за 2 год, 1 год, 30 і 10 хв, на початку), «Закинь клієнту», задачі, ранковий план і дзвінки по одному.
            Пише лише в чат власника. Тиша {d.quietFrom}–{d.quietTo} (крім зустрічей у цей час).
          </p>
          <p className="text-[11px] mt-1 text-[var(--text-dim)]">
            Токен {env.token ? "✓" : "✗ (OWNER_BOT_TOKEN)"} · секрет вебхука {env.webhookSecret ? "✓" : "✗ (OWNER_BOT_WEBHOOK_SECRET)"} · CRON_SECRET {env.cron ? "✓" : "✗"}
          </p>
        </div>
        <button type="button" role="switch" aria-checked={d.enabled} aria-label="Бот власника" disabled={busy}
          onClick={() => save({ ...d, enabled: !d.enabled })}
          className={`relative w-10 h-6 rounded-full transition-colors cursor-pointer ${d.enabled ? "bg-[var(--accent)]" : "bg-white/10"}`}>
          <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${d.enabled ? "left-[18px]" : "left-0.5"}`} />
        </button>
      </div>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="text-xs text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer">{open ? "Сховати параметри" : "Параметри й тексти…"}</button>
      {open && (
        <div className="space-y-3 text-xs text-[var(--text-muted)]">
          <div className="flex flex-wrap gap-3 items-center">
            <label className="flex items-center gap-1.5">Чат власника <input className={`${inp} w-32`} value={d.chatId} onChange={(e) => setD({ ...d, chatId: e.target.value })} /></label>
            <label className="flex items-center gap-1.5">Часовий пояс <input className={`${inp} w-36`} value={d.tz} onChange={(e) => setD({ ...d, tz: e.target.value })} /></label>
            <label className="flex items-center gap-1.5">Початок дня (пн–пт) <input className={`${inp} w-16`} value={d.workdayStart} onChange={(e) => setD({ ...d, workdayStart: e.target.value })} /></label>
            <label className="flex items-center gap-1.5">Тиша з <input className={`${inp} w-14`} value={d.quietFrom} onChange={(e) => setD({ ...d, quietFrom: e.target.value })} /> до <input className={`${inp} w-14`} value={d.quietTo} onChange={(e) => setD({ ...d, quietTo: e.target.value })} /></label>
            <label className="flex items-center gap-1.5">«Передоплата» довше, дн <input type="number" min={0} className={`${inp} w-14`} value={d.prepaymentDays} onChange={(e) => setD({ ...d, prepaymentDays: Number(e.target.value) })} /></label>
          </div>
          <div className="flex flex-wrap gap-3 items-center">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={d.push.enabled} onChange={(e) => setD({ ...d, push: { ...d.push, enabled: e.target.checked } })} /> Автозадача «Запушити» через робочих днів:</label>
            {Object.keys(d.push.days).map((k) => (
              <label key={k} className="flex items-center gap-1">{STAGE_NAMES[k] ?? k}
                <input type="number" min={0} max={30} className={`${inp} w-12`} value={d.push.days[k]} onChange={(e) => setD({ ...d, push: { ...d.push, days: { ...d.push.days, [k]: Number(e.target.value) } } })} /></label>
            ))}
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            {Object.keys(d.clientText).map((lang) => (
              <label key={lang} className="space-y-1"><span>«Закинь клієнту» — {LANGS[lang] ?? lang} ({"{time}"} = час зустрічі)</span>
                <textarea rows={2} className={`${inp} w-full resize-y`} value={d.clientText[lang]} onChange={(e) => setD({ ...d, clientText: { ...d.clientText, [lang]: e.target.value } })} /></label>
            ))}
          </div>
          <div className="grid gap-2 md:grid-cols-3">
            {Object.keys(d.stageTemplates).map((k) => (
              <label key={k} className="space-y-1"><span>Шаблон: {STAGE_NAMES[k] ?? k}</span>
                <input className={`${inp} w-full`} value={d.stageTemplates[k]} onChange={(e) => setD({ ...d, stageTemplates: { ...d.stageTemplates, [k]: e.target.value } })} /></label>
            ))}
          </div>
          <button onClick={() => save()} disabled={busy || !dirty} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-black cursor-pointer disabled:opacity-50" style={{ background: "var(--accent)" }}>
            <Save size={13} /> Зберегти параметри
          </button>
        </div>
      )}
    </section>
  );
}
