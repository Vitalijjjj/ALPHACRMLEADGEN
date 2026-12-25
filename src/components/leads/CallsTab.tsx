"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronDown, Download, Mic, Pause, Pencil, Play, RotateCcw, Search, Sparkles, Square, Upload, X } from "lucide-react";
import { toast, toastError } from "@/components/ui/toast";
import { AUDIO_ACCEPT, CALL_STATUS_LABEL, MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS, fmtClock, searchSegments, type CallStatus, type Segment } from "@/lib/voice";
import { ANALYSIS_FIELDS, FIELD_LABEL, fieldFromText, fieldText, type Analysis, type AnalysisField, type Decisions } from "@/lib/callAnalysis";

type Call = { id: string; source: string; fileName: string | null; durationSec: number | null; status: CallStatus; progress: number | null; language: string | null; segments: Segment[] | null; error: string | null; elapsedSec: number | null; createdAt: string };
type Worker = { seen: boolean; alive: boolean; lastSeen: string | null; queue: number; model: string | null };
type AnalysisRow = { id: string; callId: string; data: Analysis; decisions: Decisions; createdAt: string };

const STATUS_STYLE: Record<CallStatus, string> = {
  uploading: "bg-sky-500/15 text-sky-300", queued: "bg-amber-500/15 text-amber-300", processing: "bg-violet-500/15 text-violet-300",
  done: "bg-green-500/15 text-green-300", error: "bg-red-500/15 text-red-300",
};
const LANG: Record<string, string> = { uk: "українська", ru: "російська", pl: "польська", en: "англійська" };
const btn = "flex items-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg border border-white/[0.1] text-xs text-[var(--text)] hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-40";
const fmtDate = (d: string) => new Date(d).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** the length of an audio file, read by the browser (null if it can't tell) */
function audioDuration(file: Blob): Promise<number | null> {
  return new Promise((res) => {
    const a = document.createElement("audio");
    const url = URL.createObjectURL(file);
    const done = (v: number | null) => { URL.revokeObjectURL(url); res(v); };
    a.preload = "metadata";
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : null);
    a.onerror = () => done(null);
    a.src = url;
    setTimeout(() => done(null), 8000);
  });
}

// «Розмови» tab of the lead card: record / upload → the owner's Mac worker transcribes (whisper.cpp) → transcript + AI suggestions.
// The audio goes from the browser straight to the Mac (http://127.0.0.1:3005) — never to the CRM server.
export default function CallsTab({ leadId, canEdit, onChanged }: { leadId: string; canEdit: boolean; onChanged: () => void }) {
  const qc = useQueryClient();
  const key = ["lead-calls", leadId];
  const q = useQuery({
    queryKey: key,
    queryFn: async (): Promise<{ calls: Call[]; worker: Worker }> => { const r = await fetch(`/api/leads/${leadId}/calls`); if (!r.ok) throw new Error(String(r.status)); return r.json(); },
    refetchInterval: (qq) => (qq.state.data?.calls.some((c) => c.status !== "done" && c.status !== "error") ? 5000 : false),
  });
  const an = useQuery({
    queryKey: ["lead-analysis", leadId],
    queryFn: async (): Promise<{ analyses: AnalysisRow[] }> => { const r = await fetch(`/api/leads/${leadId}/analysis`); if (!r.ok) throw new Error(String(r.status)); return r.json(); },
    refetchInterval: (qq) => (q.data?.calls.some((c) => c.status === "done" && !qq.state.data?.analyses.some((a) => a.callId === c.id)) ? 15000 : false),
  });
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState<{ url: string; name: string } | null>(null); // a recording that could not reach the Mac — save it to disk
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); onChanged(); };

  async function send(blob: Blob, source: "record" | "upload", name: string, durationSec: number | null) {
    setBusy(true);
    let callId: string | null = null;
    try {
      const r = await fetch(`/api/leads/${leadId}/calls`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source, fileName: name, durationSec }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? String(r.status));
      callId = j.id;
      const up = await fetch(j.upload.url, { method: "POST", headers: { "x-upload-token": j.upload.token, "x-file-name": encodeURIComponent(name), ...(j.upload.hint ? { "x-hint": j.upload.hint } : {}), "Content-Type": blob.type || "application/octet-stream" }, body: blob });
      if (!up.ok) throw new Error((await up.json().catch(() => ({}))).error ?? `Mac-воркер відповів ${up.status}`);
      toast({ kind: "success", title: "Розмови", text: "Аудіо на Mac — у черзі на розпізнавання", duration: 2200 });
    } catch (e) {
      const msg = e instanceof TypeError ? "Mac-воркер недоступний (він запущений? див. voice-worker/README.md)" : e instanceof Error ? e.message : String(e);
      if (callId) await fetch(`/api/leads/${leadId}/calls/${callId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "uploadFailed", error: msg }) }).catch(() => {});
      if (source === "record") setLost({ url: URL.createObjectURL(blob), name });
      toastError(msg);
    } finally { setBusy(false); refresh(); }
  }
  async function pick(f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_AUDIO_BYTES) return toastError("Файл більший за 400 МБ");
    const d = await audioDuration(f);
    if (d && d > MAX_AUDIO_SECONDS) return toastError("Запис довший за 2 години");
    await send(f, "upload", f.name, d);
  }
  async function retry(id: string) {
    const r = await fetch(`/api/leads/${leadId}/calls/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "retry" }) });
    if (!r.ok) toastError((await r.json().catch(() => ({}))).error ?? "Не вдалося"); refresh();
  }

  const calls = q.data?.calls ?? [];
  const w = q.data?.worker;
  const waiting = calls.some((c) => c.status === "queued" || c.status === "processing");
  return (
    <div className="p-4 sm:p-6 max-w-3xl space-y-4">
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <Recorder disabled={busy} onDone={(b, sec) => send(b, "record", `запис-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-")}.webm`, sec)} />
          <button type="button" className={btn} disabled={busy} onClick={() => fileRef.current?.click()}><Upload size={13} /> Завантажити аудіо</button>
          <input ref={fileRef} type="file" accept={AUDIO_ACCEPT} className="hidden" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
          <span className="text-[11px] text-[var(--text-dim)]">mp3, m4a, ogg, webm, wav · до 2 год</span>
        </div>
      )}
      {w && (!w.alive && (waiting || !w.seen)) && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] p-2.5 text-xs text-amber-200">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" />
          <span>{w.seen ? `Mac-воркер не на зв'язку з ${fmtDate(w.lastSeen!)}. Черга збережена на Mac — розпізнавання продовжиться, коли він прокинеться.` : "Mac-воркер ще жодного разу не підключався. Запусти його (voice-worker/README.md), інакше аудіо нікуди передати."}</span>
        </div>
      )}
      {lost && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-red-500/25 bg-red-500/[0.06] p-2.5 text-xs text-red-200">
          Запис не дійшов до Mac. Збережи його, щоб не втратити, і завантаж пізніше:
          <a href={lost.url} download={lost.name} className={btn}><Download size={13} /> Зберегти запис</a>
          <button type="button" onClick={() => { URL.revokeObjectURL(lost.url); setLost(null); }} className="ml-auto text-[var(--text-dim)] cursor-pointer" aria-label="Закрити"><X size={14} /></button>
        </div>
      )}
      {q.isLoading && <p className="text-sm text-[var(--text-dim)]">Завантаження…</p>}
      {!q.isLoading && !calls.length && <p className="text-sm text-[var(--text-dim)]">Розмов ще немає. Запиши дзвінок або завантаж аудіо — транскрипт зʼявиться тут.</p>}
      {calls.map((c) => (
        <CallCard key={c.id} call={c} canEdit={canEdit} onRetry={() => retry(c.id)} leadId={leadId}
          analysis={an.data?.analyses.find((a) => a.callId === c.id) ?? null} onDecided={() => { qc.invalidateQueries({ queryKey: ["lead-analysis", leadId] }); onChanged(); }} />
      ))}
    </div>
  );
}

function Recorder({ disabled, onDone }: { disabled: boolean; onDone: (b: Blob, sec: number) => void }) {
  const [state, setState] = useState<"idle" | "rec" | "paused">("idle");
  const [sec, setSec] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopTick = () => { if (tick.current) clearInterval(tick.current); tick.current = null; };
  const secRef = useRef(0); // the recorded seconds for onDone — read outside a state updater (StrictMode replays updaters → double upload)
  const startTick = () => { stopTick(); tick.current = setInterval(() => { secRef.current += 1; setSec(secRef.current); }, 1000); };
  useEffect(() => () => { stopTick(); rec.current?.stream.getTracks().forEach((t) => t.stop()); }, []);
  useEffect(() => { if (state === "rec" && sec >= MAX_AUDIO_SECONDS) rec.current?.stop(); }, [sec, state]);
  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
      const r = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32_000 } : undefined);
      chunks.current = [];
      r.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
      r.onstop = () => {
        stopTick(); stream.getTracks().forEach((t) => t.stop());
        const b = new Blob(chunks.current, { type: r.mimeType || "audio/webm" });
        const recorded = secRef.current;
        secRef.current = 0;
        setState("idle"); setSec(0);
        if (b.size) onDone(b, recorded);
      };
      r.start(10_000);
      rec.current = r; secRef.current = 0; setSec(0); setState("rec"); startTick();
    } catch { toastError("Немає доступу до мікрофона — дозволь його в браузері"); }
  }
  if (state === "idle") return <button type="button" className={btn} disabled={disabled} onClick={start}><Mic size={13} className="text-red-400" /> Запис</button>;
  return (
    <div className="flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/[0.06] px-2 py-1">
      <span className={`w-2 h-2 rounded-full bg-red-500 ${state === "rec" ? "animate-pulse" : "opacity-40"}`} />
      <span className="text-xs tabular-nums text-[var(--text)] w-14">{fmtClock(sec)}</span>
      {state === "rec"
        ? <button type="button" className={btn} onClick={() => { rec.current?.pause(); stopTick(); setState("paused"); }}><Pause size={13} /> Пауза</button>
        : <button type="button" className={btn} onClick={() => { rec.current?.resume(); startTick(); setState("rec"); }}><Play size={13} /> Далі</button>}
      <button type="button" className={btn} onClick={() => rec.current?.stop()}><Square size={12} /> Стоп</button>
    </div>
  );
}

function CallCard({ call: c, canEdit, onRetry, analysis, leadId, onDecided }: { call: Call; canEdit: boolean; onRetry: () => void; analysis: AnalysisRow | null; leadId: string; onDecided: () => void }) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const segs = useMemo(() => c.segments ?? [], [c.segments]);
  const hits = useMemo(() => new Set(searchSegments(segs, find)), [segs, find]);
  const shown = find.trim() ? segs.filter((_, i) => hits.has(i)) : segs;
  return (
    <div className="rounded-xl border border-white/[0.08] bg-white/[0.02]">
      <div className="flex flex-wrap items-center gap-2 p-3">
        <span className="text-[13px] text-[var(--text)] tabular-nums">{fmtDate(c.createdAt)}</span>
        {c.durationSec ? <span className="text-xs text-[var(--text-muted)] tabular-nums">{fmtClock(c.durationSec)}</span> : null}
        <span className="text-xs text-[var(--text-dim)]">{c.source === "record" ? "запис" : c.fileName ?? "файл"}</span>
        <span className={`px-2 py-0.5 rounded-full text-[11px] ${STATUS_STYLE[c.status]}`}>{CALL_STATUS_LABEL[c.status]}{c.status === "processing" && c.progress ? ` · ${c.progress}%` : ""}</span>
        {c.language && <span className="text-[11px] text-[var(--text-dim)]">{LANG[c.language] ?? c.language}</span>}
        {analysis && <span className="flex items-center gap-1 text-[11px] text-[var(--accent)]"><Sparkles size={11} /> AI</span>}
        <div className="ml-auto flex items-center gap-1.5">
          {c.status === "error" && canEdit && <button type="button" className={btn} onClick={onRetry}><RotateCcw size={13} /> Повторити</button>}
          {c.status === "done" && <button type="button" className={btn} aria-expanded={open} onClick={() => setOpen(!open)}>Транскрипт <ChevronDown size={13} className={open ? "rotate-180 transition-transform" : "transition-transform"} /></button>}
        </div>
      </div>
      {c.status === "error" && c.error && <p className="px-3 pb-3 -mt-1 text-xs text-red-300">{c.error}</p>}
      {open && (
        <div className="border-t border-white/[0.06] p-3 space-y-2">
          <label className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[var(--surface-2)] px-2">
            <Search size={13} className="text-[var(--text-dim)]" />
            <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Пошук у транскрипті" className="w-full bg-transparent py-1.5 text-[13px] text-[var(--text)] outline-none" />
            {find && <span className="text-[11px] text-[var(--text-dim)] shrink-0">{hits.size}</span>}
          </label>
          <div className="max-h-[420px] overflow-y-auto space-y-1 pr-1">
            {shown.map((s, i) => (
              <p key={i} className="text-[13px] leading-snug text-[var(--text)]"><span className="mr-2 text-[11px] tabular-nums text-[var(--text-dim)]">{fmtClock(s.start)}</span>{s.text}</p>
            ))}
            {!shown.length && <p className="text-xs text-[var(--text-dim)]">{find ? "Нічого не знайдено" : "Порожній транскрипт"}</p>}
          </div>
        </div>
      )}
      {analysis && <Proposals a={analysis} leadId={leadId} canEdit={canEdit} onDecided={onDecided} />}
    </div>
  );
}

// «Пропозиції AI»: nothing reaches the lead without the owner — each field: Застосувати / Відхилити / Редагувати.
function Proposals({ a, leadId, canEdit, onDecided }: { a: AnalysisRow; leadId: string; canEdit: boolean; onDecided: () => void }) {
  const [edit, setEdit] = useState<{ f: AnalysisField; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const fields = ANALYSIS_FIELDS.filter((f) => a.data[f] !== undefined);
  async function decide(f: AnalysisField, action: "apply" | "reject", value?: unknown) {
    setBusy(f);
    try {
      const r = await fetch(`/api/leads/${leadId}/analysis/${a.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ field: f, action, value }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? String(r.status));
      if (j.taskId) toast({ kind: "success", title: "Наступний крок", text: "Задачу створено", duration: 1800 });
      setEdit(null); onDecided();
    } catch (e) { toastError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  }
  return (
    <div className="border-t border-white/[0.06] p-3 space-y-2">
      <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--text)]"><Sparkles size={13} className="text-[var(--accent)]" /> Пропозиції AI</h4>
      <p className="text-[11px] text-[var(--text-dim)]">У лід нічого не записано. Застосуй, відхили або відредагуй кожне поле.</p>
      {fields.map((f) => {
        const d = a.decisions[f];
        const text = fieldText(f, d?.state === "applied" && d.value !== undefined ? d.value : a.data[f]);
        return (
          <div key={f} className={`rounded-lg border p-2.5 ${d?.state === "applied" ? "border-green-500/25 bg-green-500/[0.04]" : d?.state === "rejected" ? "border-white/[0.05] opacity-60" : "border-white/[0.08]"}`}>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-[var(--text-muted)]">{FIELD_LABEL[f]}</span>
              {d && <span className="text-[11px] text-[var(--text-dim)]">{d.state === "applied" ? "застосовано" : "відхилено"}</span>}
            </div>
            {edit?.f === f ? (
              <textarea autoFocus value={edit.text} onChange={(e) => setEdit({ f, text: e.target.value })}
                className="mt-1.5 w-full min-h-[80px] px-2 py-1.5 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[13px] text-[var(--text)] outline-none focus:border-[var(--accent)]" />
            ) : <p className="mt-1 whitespace-pre-line text-[13px] text-[var(--text)]">{text}</p>}
            {canEdit && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {edit?.f === f ? (
                  <>
                    <button type="button" className={btn} disabled={busy === f} onClick={() => decide(f, "apply", fieldFromText(f, edit.text))}><Check size={13} /> Зберегти й застосувати</button>
                    <button type="button" className={btn} onClick={() => setEdit(null)}>Скасувати</button>
                  </>
                ) : (
                  <>
                    {d?.state !== "applied" && <button type="button" className={btn} disabled={busy === f} onClick={() => decide(f, "apply")}><Check size={13} /> Застосувати</button>}
                    {d?.state !== "rejected" && <button type="button" className={btn} disabled={busy === f} onClick={() => decide(f, "reject")}><X size={13} /> Відхилити</button>}
                    <button type="button" className={btn} onClick={() => setEdit({ f, text })}><Pencil size={13} /> Редагувати</button>
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
