"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Copy, Eye, KeyRound, Languages, Presentation, RefreshCw, Trash2 } from "lucide-react";
import { toast, toastError } from "@/components/ui/toast";
import { CLICK_LABEL, KP_LANGS, KP_LANG_LABEL, type KpLang } from "@/lib/kpLabels";

type Kp = {
  status: "published" | "blocked" | "unpublished"; missing: string[]; error: string | null; url: string | null; pin: boolean; ttlDays: number;
  expiresAt: string | null; publishedAt: string | null; expired: boolean; slides: string[];
  stats: { opens: number; lastOpen: string | null; maxSlide: number; total: number; priceSec: number; clicks: Record<string, number> };
};
type LangInfo = { lang: KpLang; auto: boolean; foreign: string[] };
type Resp = { kp: Kp | null; lang: LangInfo | null; enabled?: boolean };
const btn = "flex items-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg border border-white/[0.1] text-xs text-[var(--text)] hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-40";
const fmt = (d: string) => new Date(d).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Kyiv" });

// Card → «КП»: the presentation on the site (built automatically when the lead reaches the КП stage). The link goes to the client
// only from the owner — nothing is sent automatically.
export default function KpTab({ leadId, canEdit, onChanged }: { leadId: string; canEdit: boolean; onChanged: () => void }) {
  const qc = useQueryClient();
  const key = ["lead-kp", leadId];
  const q = useQuery({ queryKey: key, queryFn: async (): Promise<Resp> => { const r = await fetch(`/api/leads/${leadId}/kp`); if (!r.ok) throw new Error(String(r.status)); return r.json(); } });
  const [busy, setBusy] = useState(false);
  const [pin, setPin] = useState("");
  const kp = q.data?.kp ?? null;
  const li = q.data?.lang ?? null;
  async function act(body: Record<string, unknown>, ok: string) {
    setBusy(true);
    try {
      const r = await fetch(`/api/leads/${leadId}/kp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (j.kp !== undefined) qc.setQueryData(key, { kp: j.kp, lang: j.lang ?? q.data?.lang ?? null, enabled: j.enabled ?? q.data?.enabled });
      if (!r.ok) throw new Error(j.error ?? String(r.status));
      toast({ kind: "success", title: "КП", text: ok, duration: 1800 }); onChanged();
    } catch (e) { toastError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  const s = kp?.stats;
  // Вимикач КП (KP_PUBLISH_ENABLED): публікація на сайт — окремим етапом
  if (q.data && q.data.enabled === false) return (
    <div className="p-4 sm:p-6 max-w-3xl space-y-3">
      <div className="flex items-center gap-2"><Presentation size={16} className="text-[var(--accent)]" /><h3 className="text-sm font-semibold text-[var(--text)]">КП-презентація</h3></div>
      <p className="rounded-lg border border-white/[0.08] bg-white/[0.02] p-3 text-sm text-[var(--text-muted)]">Публікація КП на сайт — окремим етапом. Зараз перехід на стадію «Комерційна пропозиція» нічого не публікує.</p>
      <a className={`${btn} w-fit`} href={`/api/leads/${leadId}/kp/preview`} target="_blank" rel="noopener noreferrer"><Eye size={13} /> Прев&apos;ю</a>
    </div>
  );
  const clicks = s ? Object.entries(s.clicks).map(([k, n]) => `${CLICK_LABEL[k] ?? k}${n > 1 ? ` ×${n}` : ""}`) : [];
  return (
    <div className="p-4 sm:p-6 max-w-3xl space-y-4">
      <div className="flex items-center gap-2"><Presentation size={16} className="text-[var(--accent)]" /><h3 className="text-sm font-semibold text-[var(--text)]">КП-презентація</h3></div>
      {li && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Languages size={13} className="text-[var(--text-dim)]" />
            <span className="text-xs text-[var(--text-muted)]">Мова КП</span>
            <div role="radiogroup" aria-label="Мова КП" className="flex gap-1">
              {KP_LANGS.map((l) => (
                <button key={l} type="button" role="radio" aria-checked={li.lang === l} disabled={!canEdit || busy} title={KP_LANG_LABEL[l]}
                  onClick={() => li.lang !== l && act({ action: "lang", lang: l }, `Мова КП: ${KP_LANG_LABEL[l]}${kp?.status === "published" ? " — натисніть «Оновити КП»" : ""}`)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold uppercase transition-colors cursor-pointer disabled:cursor-default ${li.lang === l ? "bg-[var(--accent)] text-white" : "border border-white/[0.1] text-[var(--text-muted)] hover:bg-white/[0.06]"}`}>{l}</button>
              ))}
            </div>
            <span className="text-[11px] text-[var(--text-dim)]">{li.auto ? "автоматично — мова сторінки заявки" : canEdit ? <button type="button" className="underline cursor-pointer" disabled={busy} onClick={() => act({ action: "lang", lang: null }, "Мова КП — автоматично")}>повернути автоматичну</button> : "вибрано вручну"}</span>
          </div>
          {li.foreign.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] p-2.5 text-xs text-amber-200">
              <AlertTriangle size={14} className="shrink-0 mt-0.5" />
              <span>Частина даних не цією мовою ({KP_LANG_LABEL[li.lang]}): {li.foreign.join(", ")}. Дані з розмови не перекладаються автоматично — виправте їх у полях ліда або в AI-розборі.</span>
            </div>
          )}
        </div>
      )}
      {!kp && <p className="text-sm text-[var(--text-muted)]">КП збирається сама, коли лід переходить на стадію «КП» (налаштування → «Зв&apos;язок і КП»). Потрібні: ім&apos;я / назва, тип сайту, ціна, терміни й хоча б одне підтверджене поле з AI-розбору.</p>}
      {kp?.status === "blocked" && (kp.missing.length > 0 || kp.error) && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] p-2.5 text-xs text-amber-200">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" /><span>{kp.missing.length ? `КП не створено: бракує ${kp.missing.join(", ")}` : kp.error}</span>
        </div>
      )}
      {kp?.status === "published" && kp.url && (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate text-xs text-[var(--text)]">{kp.url}</code>
            <button type="button" className={btn} onClick={() => { void navigator.clipboard.writeText(kp.url!); toast({ kind: "success", title: "КП", text: "Посилання скопійовано", duration: 1500 }); }}><Copy size={13} /> Скопіювати</button>
          </div>
          <p className="text-xs text-[var(--text-muted)]">{kp.expired ? "Термін дії минув — клієнт бачить «Пропозиція більше не діє»." : `Діє до ${fmt(kp.expiresAt!)}`}{kp.pin ? " · з PIN" : ""}</p>
        </div>
      )}
      {kp?.status === "unpublished" && <p className="text-sm text-[var(--text-muted)]">Знято з публікації. «Оновити КП» опублікує за тією самою адресою.</p>}
      {s && s.opens > 0 && (
        <p className="text-[13px] text-[var(--text)]">Відкрито {s.opens} раз{s.opens % 10 >= 2 && s.opens % 10 <= 4 && (s.opens < 10 || s.opens > 20) ? "и" : ""}, востаннє {fmt(s.lastOpen!)}, догорнув до слайда {s.maxSlide} з {s.total}{s.priceSec ? `, на слайді «Вартість» — ${s.priceSec} с` : ""}{clicks.length ? `, клікнув ${clicks.join(", ")}` : ""}.</p>
      )}
      {s && kp?.status === "published" && s.opens === 0 && <p className="text-xs text-[var(--text-dim)]">Ще не відкривали.</p>}
      <div className="flex flex-wrap gap-2">
        <a className={btn} href={`/api/leads/${leadId}/kp/preview`} target="_blank" rel="noopener noreferrer"><Eye size={13} /> Прев&apos;ю</a>
        {canEdit && <button type="button" className={btn} disabled={busy} onClick={() => act({ action: "publish" }, "КП оновлено")}><RefreshCw size={13} /> {kp?.status === "published" ? "Оновити КП" : "Опублікувати КП"}</button>}
        {canEdit && kp?.status === "published" && <button type="button" className={`${btn} hover:!text-red-400`} disabled={busy} onClick={() => act({ action: "unpublish" }, "Знято з публікації")}><Trash2 size={13} /> Зняти з публікації</button>}
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
          <KeyRound size={13} className="text-[var(--text-dim)]" />
          <input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder={kp?.pin ? "новий PIN" : "PIN (4–6 цифр)"} aria-label="PIN"
            className="w-36 px-2 py-1.5 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[13px] text-[var(--text)] outline-none focus:border-[var(--accent)]" />
          <button type="button" className={btn} disabled={busy || !/^\d{4,6}$/.test(pin)} onClick={() => { void act({ action: "options", pin }, "PIN збережено"); setPin(""); }}>Зберегти PIN</button>
          {kp?.pin && <button type="button" className={btn} disabled={busy} onClick={() => act({ action: "options", pin: null }, "PIN прибрано")}>Без PIN</button>}
          <label className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] ml-auto">Термін дії, днів
            <input type="number" min={1} max={365} defaultValue={kp?.ttlDays ?? 30} key={kp?.ttlDays ?? 30}
              onBlur={(e) => { const n = Number(e.target.value); if (n !== (kp?.ttlDays ?? 30)) void act({ action: "options", ttlDays: n }, "Термін дії збережено"); }}
              className="w-16 px-2 py-1 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[13px] text-[var(--text)] outline-none" />
          </label>
        </div>
      )}
    </div>
  );
}
