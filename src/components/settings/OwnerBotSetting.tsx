"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Copy, KeyRound, Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { toast, toastError } from "@/components/ui/toast";
import type { OwnerBotSettings } from "@/lib/ownerBot";

const KEY = ["setting-owner-bot"];
type PersonRow = { name: string; telegramId: number | string; userId: string | null };
type View = OwnerBotSettings & {
  token: { active: boolean; hint: string | null; createdAt: string | null };
  testMode: boolean; people: (PersonRow & { role: string })[]; users: { id: string; name: string }[];
  queue: { pending: number; failed: number; delivered24: number; lastFailed: { id: string; type: string; error: string | null }[] } | null;
};
const inp = "px-2 py-1 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]";
const STAGE_NAMES: Record<string, string> = {
  NEW_LEAD: "Новий лід", QUALIFICATION: "Кваліфікація", QUALIFIED: "Цільовий лід", MISSED_CALL: "НДЗ", SCHEDULED_PROPOSAL: "Зустріч призначена",
  PROPOSAL: "КП", MEETING_DONE: "Зустріч проведена", PRE_AGREED: "Попередньо погоджено", INVOICE: "Інвойс",
};
const LANGS: Record<string, string> = { uk: "Українською", ru: "Російською", en: "Англійською", pl: "Польською" };

function Switch({ on, label, onClick, disabled }: { on: boolean; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onClick}
      className={`relative w-10 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${on ? "bg-[var(--accent)]" : "bg-white/10"}`}>
      <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${on ? "left-[18px]" : "left-0.5"}`} />
    </button>
  );
}

// Settings (owner) → Бот: events for the owner's AI bot (the CRM itself never writes to Telegram), the token, test mode, people.
export default function OwnerBotSetting() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: async (): Promise<View> => { const r = await fetch("/api/settings/owner-bot"); if (!r.ok) throw new Error(String(r.status)); return r.json(); } });
  const [d, setD] = useState<OwnerBotSettings | null>(null);
  const [people, setPeople] = useState<PersonRow[] | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null); // the token, shown once
  /* eslint-disable react-hooks/set-state-in-effect -- local drafts from the loaded settings */
  useEffect(() => { if (q.data && !d) setD(pick(q.data)); }, [q.data, d]);
  useEffect(() => { if (q.data && !people) setPeople(q.data.people.map(({ name, telegramId, userId }) => ({ name, telegramId, userId }))); }, [q.data, people]);
  /* eslint-enable react-hooks/set-state-in-effect */
  if (!d || !q.data || !people) return null;
  const v = q.data;
  const dirty = JSON.stringify(d) !== JSON.stringify(pick(v)) || JSON.stringify(people) !== JSON.stringify(v.people.map(({ name, telegramId, userId }) => ({ name, telegramId, userId })));

  async function call(method: "PUT" | "POST", body: unknown, ok: string) {
    setBusy(true);
    try {
      const r = await fetch("/api/settings/owner-bot", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? String(r.status));
      if (typeof j.newToken === "string") setFresh(j.newToken);
      const { newToken: _t, retried: _r, ...rest } = j; void _t; void _r;
      const next = rest as View;
      qc.setQueryData(KEY, next); setD(pick(next)); setPeople(next.people.map(({ name, telegramId, userId }) => ({ name, telegramId, userId })));
      toast({ kind: "success", title: "Бот", text: ok, duration: 1800 });
    } catch (e) { toastError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  const save = (next = d!, extra: Record<string, unknown> = {}) => call("PUT", { ...next, people, ...extra }, "Збережено");

  return (
    <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-start gap-3">
        <Bot size={14} className="text-[var(--text-dim)] mt-0.5" />
        <div className="flex-1 min-w-[240px]">
          <div className="text-[13px] font-medium text-[var(--text)]">Бот (AI-бот власника в Telegram)</div>
          <p className="text-xs text-[var(--text-muted)] mt-1 max-w-2xl">
            CRM нічого не пише в Telegram сама: складає події (нові ліди, зустрічі, «Закинь клієнту», задачі, «Запушити», ранковий план, дзвінки)
            у чергу, а ваш AI-бот щохвилини їх забирає й доставляє. Тиша {d.quietFrom}–{d.quietTo} (крім нагадувань про зустрічі).
          </p>
          {v.queue && <p className="text-[11px] mt-1 text-[var(--text-dim)]">Черга: чекають {v.queue.pending} · доставлено за 24 год {v.queue.delivered24} · не вдалося {v.queue.failed}
            {v.queue.failed > 0 && <button disabled={busy} onClick={() => call("POST", { action: "retry" }, "Повторимо")} className="ml-2 inline-flex items-center gap-1 underline cursor-pointer"><RotateCcw size={11} /> Повторити</button>}</p>}
        </div>
        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">Події <Switch on={d.enabled} label="Події для бота" disabled={busy} onClick={() => save({ ...d, enabled: !d.enabled })} /></div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
        <KeyRound size={13} className="text-[var(--text-dim)]" />
        {v.token.active ? <span>Токен активний · закінчується на …{v.token.hint}</span> : <span>Токена немає — бот не зможе підключитись</span>}
        <button disabled={busy} onClick={() => call("POST", { action: "token" }, "Новий токен")} className="px-2 py-1 rounded-md border border-[var(--border)] hover:text-[var(--text)] cursor-pointer">{v.token.active ? "Перевипустити" : "Випустити токен"}</button>
        {v.token.active && <button disabled={busy} onClick={() => { if (confirm("Відкликати токен? Бот одразу втратить доступ.")) void call("POST", { action: "revoke" }, "Токен відкликано"); }} className="px-2 py-1 rounded-md border border-[var(--border)] hover:text-[var(--text)] cursor-pointer">Відкликати</button>}
        <span className="flex items-center gap-2 ml-auto">Тестовий режим <Switch on={v.testMode} label="Тестовий режим" disabled={busy} onClick={() => save(d, { testMode: !v.testMode })} /></span>
      </div>
      {fresh && (
        <div className="rounded-lg border border-[var(--accent)]/40 bg-[var(--surface-2)] p-3 text-xs space-y-1">
          <div className="text-[var(--text)] font-medium">Новий токен — показується лише зараз. Скопіюйте його в бота.</div>
          <div className="flex items-center gap-2"><code className="break-all text-[var(--text)]">{fresh}</code>
            <button onClick={() => { void navigator.clipboard.writeText(fresh); toast({ kind: "success", title: "Скопійовано", duration: 1200 }); }} className="cursor-pointer" aria-label="Копіювати"><Copy size={13} /></button>
            <button onClick={() => setFresh(null)} className="ml-auto underline cursor-pointer">Готово</button></div>
        </div>
      )}
      {v.testMode && <p className="text-[11px] text-[var(--text-dim)]">Тестовий режим: події для інших людей приходять власнику копією з позначкою «для кого»; діяти від імені інших бот не може.</p>}

      <div className="space-y-1.5 text-xs text-[var(--text-muted)]">
        <div className="text-[var(--text)] font-medium">Люди бота (Telegram id → права CRM)</div>
        {people.map((p, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input className={`${inp} w-36`} placeholder="Імʼя (як у задачах)" value={p.name} onChange={(e) => setPeople(people.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            <input className={`${inp} w-32`} inputMode="numeric" placeholder="Telegram id" value={String(p.telegramId)} onChange={(e) => setPeople(people.map((x, j) => (j === i ? { ...x, telegramId: e.target.value.replace(/\D/g, "") } : x)))} />
            {p.userId === "owner" ? <span>Власник</span> : (
              <select className={inp} value={p.userId ?? ""} onChange={(e) => setPeople(people.map((x, j) => (j === i ? { ...x, userId: e.target.value || null } : x)))}>
                <option value="">Без доступу до CRM</option>
                {v.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            )}
            {p.userId !== "owner" && <button onClick={() => setPeople(people.filter((_, j) => j !== i))} aria-label="Прибрати" className="cursor-pointer"><Trash2 size={12} /></button>}
          </div>
        ))}
        <button onClick={() => setPeople([...people, { name: "", telegramId: "", userId: null }])} className="inline-flex items-center gap-1 hover:text-[var(--text)] cursor-pointer"><Plus size={12} /> Додати людину</button>
      </div>

      <button onClick={() => setOpen(!open)} aria-expanded={open} className="text-xs text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer">{open ? "Сховати параметри" : "Параметри й тексти…"}</button>
      {open && (
        <div className="space-y-3 text-xs text-[var(--text-muted)]">
          <div className="flex flex-wrap gap-3 items-center">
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
        </div>
      )}
      {dirty && (
        <button onClick={() => save()} disabled={busy} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-black cursor-pointer disabled:opacity-50" style={{ background: "var(--accent)" }}>
          <Save size={13} /> Зберегти
        </button>
      )}
    </section>
  );
}

function pick(v: View | OwnerBotSettings): OwnerBotSettings {
  const { enabled, tz, workdayStart, quietFrom, quietTo, prepaymentDays, push, clientText, stageTemplates } = v;
  return { enabled, tz, workdayStart, quietFrom, quietTo, prepaymentDays, push, clientText, stageTemplates };
}
