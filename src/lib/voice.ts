// «Розмови» of a lead: call recordings → transcript. Pure part (statuses, the upload token, the transcript shape, search).
// Audio NEVER goes to the CRM / Vercel: the browser hands it straight to the owner's Mac worker (voice-worker/), the CRM keeps only
// the status and the transcript. The worker talks to the CRM by POST /api/voice/worker/sync (Bearer VOICE_WORKER_SECRET).

export const CALL_STATUSES = ["uploading", "queued", "processing", "done", "error"] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];
export const CALL_STATUS_LABEL: Record<CallStatus, string> = {
  uploading: "передається", queued: "в черзі", processing: "розпізнається", done: "готово", error: "помилка",
};
/** the worker may move a call only forward (a late «queued» never overwrites «done»); «error» → «queued» only by «Повторити» */
const RANK: Record<CallStatus, number> = { uploading: 0, queued: 1, processing: 2, done: 3, error: 3 };
export function canMove(from: CallStatus, to: CallStatus): boolean {
  if (from === to) return to === "processing"; // progress updates
  if (from === "done") return false;
  if (from === "error") return false;
  return RANK[to] > RANK[from] || (from === "processing" && to === "queued"); // the Mac slept / restarted mid-job
}

export const MAX_AUDIO_SECONDS = 2 * 3600;
export const MAX_AUDIO_BYTES = 400 * 1024 * 1024;
export const AUDIO_EXT = ["mp3", "m4a", "ogg", "webm", "wav", "mp4", "aac", "opus"] as const;
export const AUDIO_ACCEPT = "audio/mpeg,audio/mp4,audio/x-m4a,audio/ogg,audio/webm,audio/wav,audio/x-wav,audio/aac,audio/opus,.mp3,.m4a,.ogg,.webm,.wav,.opus";
export function audioExt(name: string, mime = ""): string | null {
  const e = (name.split(".").pop() ?? "").toLowerCase();
  if ((AUDIO_EXT as readonly string[]).includes(e)) return e;
  const m = mime.toLowerCase();
  if (m.includes("webm")) return "webm";
  if (m.includes("ogg")) return "ogg";
  if (m.includes("mpeg")) return "mp3";
  if (m.includes("mp4") || m.includes("m4a") || m.includes("aac")) return "m4a";
  if (m.includes("wav")) return "wav";
  return null;
}

export type Segment = { start: number; end: number; text: string };
export const LANGS = ["uk", "ru", "pl", "en"] as const;

/** keep only sane segments: numbers, trimmed text, sorted, capped */
export function cleanSegments(raw: unknown): Segment[] {
  if (!Array.isArray(raw)) return [];
  const out: Segment[] = [];
  for (const s of raw.slice(0, 20_000)) {
    if (!s || typeof s !== "object") continue;
    const start = Number((s as Segment).start), end = Number((s as Segment).end);
    const text = String((s as Segment).text ?? "").replace(/\s+/g, " ").trim().slice(0, 4000);
    if (!text || !Number.isFinite(start) || start < 0) continue;
    out.push({ start: Math.round(start * 10) / 10, end: Number.isFinite(end) && end >= start ? Math.round(end * 10) / 10 : start, text });
  }
  return out.sort((a, b) => a.start - b.start);
}
export const transcriptText = (segs: Segment[]) => segs.map((s) => s.text).join("\n");

export const fmtClock = (sec: number) => {
  const s = Math.max(0, Math.floor(sec)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(r).padStart(2, "0")}`;
};

/** search in a transcript: indexes of matching segments (every word of the query, case / apostrophe-insensitive) */
const norm = (s: string) => s.toLowerCase().replace(/[ʼ'’`]/g, "").replace(/ё/g, "е");
export function searchSegments(segs: Segment[], q: string): number[] {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return segs.flatMap((s, i) => (words.every((w) => norm(s.text).includes(w)) ? [i] : []));
}

/** the worker is «alive» if it synced within this window */
export const WORKER_STALE_MS = 2 * 60_000;
