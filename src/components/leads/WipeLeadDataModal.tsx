"use client";

import { useState } from "react";
import { Eraser } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { toast, toastError } from "@/components/ui/toast";

// «Видалити переписку і записи цього клієнта» — the client asked to erase their data. Owner only; confirmed by typing the lead's name.
export default function WipeLeadDataModal({ open, onClose, leadId, confirmText, onDone }: { open: boolean; onClose: () => void; leadId: string; confirmText: string; onDone: () => void }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const ok = typed.trim().replace(/\s+/g, " ").toLowerCase() === confirmText.trim().replace(/\s+/g, " ").toLowerCase();
  async function wipe() {
    setBusy(true);
    try {
      const r = await fetch(`/api/leads/${leadId}/wipe`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: typed }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? String(r.status));
      toast({ kind: "success", title: "Видалено", text: `Повідомлень ${j.messages}, файлів ${j.files}, записів ${j.calls}, подій КП ${j.kpEvents}. Лід лишився.`, duration: 4000 });
      setTyped(""); onClose(); onDone();
    } catch (e) { toastError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return (
    <Modal open={open} onClose={() => { setTyped(""); onClose(); }} title="Видалити переписку і записи клієнта?">
      <div className="space-y-3 text-sm text-[var(--text-muted)]">
        <p>На запит клієнта буде стерто назавжди:</p>
        <ul className="list-disc pl-5 space-y-0.5">
          <li>усі повідомлення Telegram / WhatsApp цього ліда і файли з них;</li>
          <li>записи розмов, транскрипти й AI-розбори (аудіо на Mac видалиться при наступній синхронізації);</li>
          <li>трекінг КП: перегляди й кліки;</li>
          <li>пуші й нотатки, що цитують переписку чи розмову.</li>
        </ul>
        <p>Лід, його поля, справи й оплати лишаються. У «Журнал змін» піде запис лише з кількістю — без вмісту.</p>
        <label className="block">
          <span className="text-xs">Щоб підтвердити, введіть назву ліда: <b className="text-[var(--text)] select-all">{confirmText}</b></span>
          <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && ok && !busy) void wipe(); }} aria-label="Назва ліда для підтвердження"
            className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] outline-none focus:border-red-400" />
        </label>
      </div>
      <div className="flex justify-end gap-2 mt-5">
        <button onClick={() => { setTyped(""); onClose(); }} className="px-4 py-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer">Скасувати</button>
        <button onClick={wipe} disabled={!ok || busy} className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-red-500/15 text-red-400 border border-red-500/30 hover:bg-red-500/25 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
          <Eraser size={13} /> Видалити назавжди
        </button>
      </div>
    </Modal>
  );
}
