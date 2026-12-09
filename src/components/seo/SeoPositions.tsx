"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, History, ListPlus, Plus, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { toast, toastError } from "@/components/ui/toast";
import { POSITION_HINT, SEO_STALE_DAYS, diffDays, kyivToday, fmtPos, type PositionRow } from "@/lib/seo";
import { card } from "@/components/seo/SeoParts";

const KEY = ["seo-positions"];
const posText = (p: number | null | undefined) => (p === undefined ? "—" : p === null ? "поза топом" : String(p));
const fmtDay = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const inputCls = "bg-white/[0.04] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]";

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? "Не вдалося зберегти");
  return j;
}

// Change between the last two entries: «↑ 3» green = moved up (number got smaller); from «поза топом» into a number — «↑ у топі».
function Change({ cur, prev }: { cur: number | null | undefined; prev: number | null | undefined }) {
  if (cur === undefined || prev === undefined) return <span className="text-[var(--text-dim)]">—</span>;
  if (cur === prev) return <span className="text-[var(--text-dim)]">0</span>;
  if (prev === null) return <span className="text-[#4ade80] inline-flex items-center gap-0.5"><ArrowUp size={11} />у топі</span>;
  if (cur === null) return <span className="text-[#f87171] inline-flex items-center gap-0.5"><ArrowDown size={11} />з топу</span>;
  const up = cur < prev;
  return <span className={`inline-flex items-center gap-0.5 ${up ? "text-[#4ade80]" : "text-[#f87171]"}`}>{up ? <ArrowUp size={11} /> : <ArrowDown size={11} />}{Math.abs(prev - cur)}</span>;
}

// «Позиції»: запити, за якими стежимо вручну (поки без парсера), «Внести позиції» на дату, історія запиту.
export default function SeoPositions() {
  const qc = useQueryClient();
  const [showOff, setShowOff] = useState(false);
  const q = useQuery({ queryKey: [...KEY, showOff], queryFn: async (): Promise<PositionRow[]> => (await fetch(`/api/seo/positions${showOff ? "?all=1" : ""}`)).json() });
  const rows = q.data ?? [];
  const [adding, setAdding] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [history, setHistory] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const today = kyivToday();

  const grid = "grid grid-cols-[minmax(0,1fr)_88px_64px_56px_84px_28px] gap-x-2 items-center";
  return (
    <section className={`${card} p-3 sm:p-4 space-y-3`}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <h2 className="text-sm font-semibold text-[var(--text)]">Позиції (вручну)</h2>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">Знімаєш позицію в пошуку і вносиш сюди. «-» — поза топом. {POSITION_HINT}</p>
        </div>
        <label className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] cursor-pointer">
          <input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Не відстежуємо
        </label>
        <button onClick={() => setAdding(true)} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs border border-dashed border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer"><Plus size={13} /> Запит</button>
        <button onClick={() => setBulk(true)} disabled={!rows.some((r) => r.active)}
          className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-black cursor-pointer disabled:opacity-40" style={{ background: "var(--accent)" }}><ListPlus size={13} /> Внести позиції</button>
      </div>

      {!rows.length ? (
        <p className="text-sm text-[var(--text-dim)] py-2">{q.isLoading ? "Завантаження…" : "Запитів ще немає — «＋ Запит»."}</p>
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[520px]">
            <div className={`${grid} px-1 pb-1.5 text-[10px] uppercase tracking-wider text-[var(--text-dim)] border-b border-white/[0.05]`}>
              <span>Запит</span><span className="text-right">Позиція</span><span className="text-right">Зміна</span><span className="text-right">Краща</span><span className="text-right">Дата</span><span />
            </div>
            {rows.map((r) => {
              const stale = r.currentDate ? diffDays(r.currentDate, today) >= SEO_STALE_DAYS : false;
              return (
                <div key={r.id} className={`${grid} px-1 py-1.5 text-[13px] border-b border-white/[0.03] last:border-0 hover:bg-white/[0.02] ${r.active ? "" : "opacity-50"}`}>
                  <button onClick={() => setHistory(r.id)} className="text-left truncate text-[var(--text)] hover:text-[var(--accent)] cursor-pointer" title={r.page ?? r.query}>
                    {r.query}{r.page && <span className="ml-1.5 text-[11px] text-[var(--text-dim)]">{r.page}</span>}
                  </button>
                  <span className="text-right tabular-nums text-[var(--text)]">{posText(r.current)}</span>
                  <span className="text-right tabular-nums text-xs"><Change cur={r.current} prev={r.prev} /></span>
                  <span className="text-right tabular-nums text-[var(--text-muted)]">{r.best ?? "—"}</span>
                  <span className={`text-right tabular-nums text-xs ${stale ? "text-red-400" : "text-[var(--text-dim)]"}`} title={stale ? `Не вносили ≥ ${SEO_STALE_DAYS} днів` : undefined}>{r.currentDate ? fmtDay(r.currentDate) : "—"}</span>
                  <button onClick={() => setHistory(r.id)} title="Історія" className="text-[var(--text-dim)] hover:text-[var(--accent)] cursor-pointer flex justify-end"><History size={13} /></button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <AddQuery open={adding} onClose={() => setAdding(false)} onDone={refresh} />
      {bulk && <BulkPositions rows={rows.filter((r) => r.active)} onClose={() => setBulk(false)} onDone={refresh} />}
      {history && <HistoryModal id={history} onClose={() => setHistory(null)} onChanged={refresh} />}
    </section>
  );
}

function AddQuery({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title="Новий запит" size="sm">
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try { await send("/api/seo/positions", "POST", { query, page }); setQuery(""); setPage(""); onDone(); onClose(); }
        catch (err) { toastError(err instanceof Error ? err.message : "Помилка"); }
        finally { setBusy(false); }
      }}>
        <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Запит, напр. «розробка сайтів львів»" className={`${inputCls} w-full`} />
        <input value={page} onChange={(e) => setPage(e.target.value)} placeholder="Сторінка, яку просуваємо (необов'язково), напр. /landing" className={`${inputCls} w-full`} />
        <button disabled={busy || !query.trim()} className="w-full py-2 rounded-xl text-sm font-semibold text-black cursor-pointer disabled:opacity-50" style={{ background: "var(--accent)" }}>
          {busy ? "Зберігаю…" : "Додати"}
        </button>
      </form>
    </Modal>
  );
}

function BulkPositions({ rows, onClose, onDone }: { rows: PositionRow[]; onClose: () => void; onDone: () => void }) {
  const today = kyivToday();
  const [date, setDate] = useState(today);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title="Внести позиції" size="md">
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const r = await send("/api/seo/positions", "PUT", { date, values });
          toast({ kind: "success", title: `Збережено позицій: ${r.saved}` });
          onDone(); onClose();
        } catch (err) { toastError(err instanceof Error ? err.message : "Помилка"); }
        finally { setBusy(false); }
      }}>
        <div className="flex items-center gap-2">
          <span className="text-xs text-[var(--text-muted)]">Дата</span>
          <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={inputCls} style={{ colorScheme: "dark" }} />
          <span className="text-[11px] text-[var(--text-dim)]">порожні поля пропускаються; повторне внесення за дату перезаписує</span>
        </div>
        <div className="max-h-[55vh] overflow-y-auto space-y-1 pr-1">
          {rows.map((r) => (
            <label key={r.id} className="grid grid-cols-[minmax(0,1fr)_90px_80px] gap-2 items-center text-sm">
              <span className="truncate text-[var(--text)]" title={r.query}>{r.query}</span>
              <span className="text-right text-[11px] text-[var(--text-dim)]">було: {posText(r.current)}</span>
              <input value={values[r.id] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [r.id]: e.target.value }))} placeholder="1–1000 / -" inputMode="numeric"
                className={`${inputCls} text-right tabular-nums`} />
            </label>
          ))}
        </div>
        <button disabled={busy} className="w-full py-2 rounded-xl text-sm font-semibold text-black cursor-pointer disabled:opacity-50" style={{ background: "var(--accent)" }}>
          {busy ? "Зберігаю…" : "Зберегти"}
        </button>
      </form>
    </Modal>
  );
}

type History = {
  id: string; query: string; page: string | null; note: string | null; active: boolean;
  positions: { id: string; date: string; position: number | null }[];
  gsc: { date: string; position: number | null; clicks: number; impressions: number }[];
};
function HistoryModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const q = useQuery({ queryKey: ["seo-position", id], queryFn: async (): Promise<History> => (await fetch(`/api/seo/positions/${id}`)).json() });
  const h = q.data;
  const reload = () => { q.refetch(); onChanged(); };
  const gscAvg = (() => {
    const xs = (h?.gsc ?? []).filter((x) => x.position != null && x.impressions > 0);
    const imp = xs.reduce((s, x) => s + x.impressions, 0);
    return imp ? xs.reduce((s, x) => s + (x.position ?? 0) * x.impressions, 0) / imp : null;
  })();
  return (
    <Modal open onClose={onClose} title={h ? `«${h.query}»` : "Запит"} size="md">
      {!h ? <p className="text-sm text-[var(--text-dim)]">Завантаження…</p> : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
            {h.page && <span>Сторінка: <span className="text-[var(--text)]">{h.page}</span></span>}
            <span>Search Console, 90 днів: <span className="text-[var(--text)] tabular-nums">{fmtPos(gscAvg)}</span></span>
            <button onClick={async () => { try { await send(`/api/seo/positions/${id}`, "PATCH", { active: !h.active }); reload(); } catch (e) { toastError(e instanceof Error ? e.message : "Помилка"); } }}
              className="ml-auto px-2 py-1 rounded-md border border-[var(--border)] hover:border-[var(--accent)] cursor-pointer">
              {h.active ? "Не відстежувати" : "Відстежувати знову"}
            </button>
          </div>
          <div className="max-h-[50vh] overflow-y-auto">
            {!h.positions.length && <p className="text-sm text-[var(--text-dim)]">Позицій ще не вносили.</p>}
            {h.positions.map((p) => (
              <div key={p.id} className="group flex items-center gap-3 py-1.5 border-b border-white/[0.04] last:border-0 text-sm">
                <span className="tabular-nums text-[var(--text-muted)] w-24">{fmtDay(p.date)}</span>
                <span className="tabular-nums text-[var(--text)] flex-1">{posText(p.position)}</span>
                <button onClick={async () => { try { await send(`/api/seo/positions/${id}?position=${p.id}`, "DELETE"); reload(); } catch (e) { toastError(e instanceof Error ? e.message : "Помилка"); } }}
                  title="Видалити запис" className="sm:opacity-0 sm:group-hover:opacity-100 text-[var(--text-dim)] hover:text-red-400 cursor-pointer"><Trash2 size={13} /></button>
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
