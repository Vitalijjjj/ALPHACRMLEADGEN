"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MessageSquareText, Plus, Save, Trash2 } from "lucide-react";
import { toast, toastError } from "@/components/ui/toast";
import { CONTACT_TEMPLATES_KEY, useContactTemplates } from "@/components/leads/ContactButtons";
import { TEMPLATE_LANGS, fillTemplate, type ContactTemplate } from "@/lib/contactLinks";

const inp = "w-full px-2 py-1.5 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[13px] text-[var(--text)] outline-none focus:border-[var(--accent)]";

// Settings → «Зв'язок і КП» → first-message templates for the Telegram / WhatsApp buttons of the lead card (and the chat window).
export default function ContactTemplatesSetting() {
  const q = useContactTemplates();
  const qc = useQueryClient();
  const [items, setItems] = useState<ContactTemplate[] | null>(null);
  const [busy, setBusy] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- local draft from the loaded setting
  useEffect(() => { if (q.data && !items) setItems(q.data.items); }, [q.data, items]);
  if (!items || !q.data) return null;
  const dirty = JSON.stringify(items) !== JSON.stringify(q.data.items);
  const set = (i: number, p: Partial<ContactTemplate>) => setItems(items.map((t, j) => (j === i ? { ...t, ...p } : t)));
  async function save() {
    setBusy(true);
    try {
      const r = await fetch("/api/settings/contact-templates", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? String(r.status));
      qc.setQueryData(CONTACT_TEMPLATES_KEY, j); setItems(j.items);
      toast({ kind: "success", title: "Шаблони", text: "Збережено", duration: 1600 });
    } catch (e) { toastError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return (
    <section className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 sm:p-4 space-y-3">
      <div className="flex items-center gap-2">
        <MessageSquareText size={16} className="text-[var(--accent)]" />
        <h3 className="text-sm font-semibold text-[var(--text)]">Шаблони повідомлень</h3>
      </div>
      <p className="text-xs text-[var(--text-muted)]">Кнопки Telegram і WhatsApp у картці ліда і вікно чату пропонують ці тексти — спершу мовою КП клієнта. <code className="text-[var(--text)]">{"{ім'я}"}</code> — ім&apos;я клієнта, <code className="text-[var(--text)]">{"{посилання на КП}"}</code> — опублікована КП ліда. Повідомлення не надсилається само: текст лише підставляється.</p>
      {items.map((t, i) => (
        <div key={t.id} className="rounded-lg border border-white/[0.06] p-2.5 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input className={`${inp} sm:max-w-[260px]`} value={t.name} maxLength={80} onChange={(e) => set(i, { name: e.target.value })} aria-label="Назва шаблону" />
            <select value={t.lang ?? "uk"} onChange={(e) => set(i, { lang: e.target.value as ContactTemplate["lang"] })} aria-label="Мова шаблону"
              className="px-2 py-1.5 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-xs uppercase text-[var(--text)] outline-none">
              {TEMPLATE_LANGS.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
            {(["telegram", "whatsapp"] as const).map((ch) => (
              <label key={ch} className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] cursor-pointer">
                <input type="checkbox" checked={t.channels.includes(ch)}
                  onChange={(e) => set(i, { channels: e.target.checked ? [...t.channels, ch] : t.channels.filter((c) => c !== ch) })} />
                {ch === "telegram" ? "Telegram" : "WhatsApp"}
              </label>
            ))}
            <button type="button" onClick={() => setItems(items.filter((_, j) => j !== i))} title="Видалити шаблон" className="ml-auto p-1.5 rounded-md text-[var(--text-dim)] hover:text-red-400 cursor-pointer"><Trash2 size={14} /></button>
          </div>
          <textarea className={`${inp} min-h-[64px]`} value={t.text} maxLength={1500} onChange={(e) => set(i, { text: e.target.value })} aria-label="Текст шаблону" />
          <p className="text-[11px] text-[var(--text-dim)] whitespace-pre-wrap">Приклад: {fillTemplate(t.text, { name: "Олена", kpUrl: "https://www.alphadigitalua.com/kp/…" })}</p>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setItems([...items, { id: `t${Date.now().toString(36)}`, name: "Новий шаблон", text: "Вітаю, {ім'я}! ", channels: ["telegram", "whatsapp"], lang: "uk" }])}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] text-xs text-[var(--text)] hover:bg-white/[0.05] cursor-pointer"><Plus size={13} /> Шаблон</button>
        <button type="button" disabled={!dirty || busy} onClick={save}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--accent)] text-xs font-medium text-black disabled:opacity-40 cursor-pointer"><Save size={13} /> Зберегти</button>
      </div>
    </section>
  );
}
