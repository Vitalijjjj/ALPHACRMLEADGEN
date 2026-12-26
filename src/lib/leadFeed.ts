// «Стрічка» of a lead — ONE chronology of everything that happened with the client: conversation recordings, messenger
// messages, КП views, clicks on contact buttons (the owner's in the card and the client's in the КП), stage changes, notes.
// Pure part: the item model, classification of timeline records, КП sessions, merge + filter. No DB here.
import { CONTACT_ACTION } from "@/lib/contactLinks";
import { CLICK_LABEL } from "@/lib/kpLabels";

export const FEED_KINDS = ["call", "message", "kp", "contact", "stage", "note"] as const;
export type FeedKind = (typeof FEED_KINDS)[number];
export const FEED_LABEL: Record<FeedKind, string> = { call: "Розмови", message: "Повідомлення", kp: "КП", contact: "Кнопки зв'язку", stage: "Стадії", note: "Нотатки й події" };

export type FeedItem = {
  id: string; kind: FeedKind; at: string; title: string; text: string;
  meta?: { direction?: "in" | "out"; channel?: string; status?: string; from?: string; to?: string; callId?: string; durationSec?: number | null };
};

// ── timeline records (Activity) ──
export type ActivityRow = { id: string; type: string; content: string; createdAt: Date };
const CONTACT_LABELS = Object.values(CONTACT_ACTION).map((a) => a.label);
export const STAGE_RE = /^Статус змінено: (\S+) → (\S+)/;
export function classifyActivity(a: ActivityRow): FeedItem | null {
  if (a.type === "STATUS_CHANGE" && a.content.startsWith("Лід створено зі статусом")) return null; // technical
  const at = a.createdAt.toISOString();
  if (a.type === "STATUS_CHANGE") {
    const m = STAGE_RE.exec(a.content);
    return { id: `a:${a.id}`, kind: "stage", at, title: "Стадія", text: a.content, ...(m ? { meta: { from: m[1], to: m[2] } } : {}) };
  }
  if ((a.type === "CALL" || a.type === "MESSAGE") && CONTACT_LABELS.some((l) => a.content.startsWith(l))) {
    return { id: `a:${a.id}`, kind: "contact", at, title: "Кнопка зв'язку в картці", text: a.content };
  }
  return { id: `a:${a.id}`, kind: "note", at, title: a.type === "NOTE" ? "Нотатка" : a.type === "TASK_DONE" ? "Справу виконано" : a.type === "TASK_CREATED" ? "Справа" : "Подія", text: a.content };
}

// ── conversation recordings ──
export type CallRow = { id: string; source: string; status: string; durationSec: number | null; text: string | null; createdAt: Date };
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
export function callItem(c: CallRow): FeedItem {
  const what = c.source === "record" ? "Запис розмови" : "Завантажений запис";
  const st = c.status === "done" ? "" : c.status === "error" ? " · помилка розпізнавання" : " · розпізнається";
  const text = (c.text ?? "").replace(/\s+/g, " ").trim();
  return {
    id: `c:${c.id}`, kind: "call", at: c.createdAt.toISOString(), title: `${what}${c.durationSec ? ` · ${mmss(c.durationSec)}` : ""}${st}`,
    text: text.length > 220 ? `${text.slice(0, 220).replace(/\s+\S*$/, "")}…` : text, meta: { callId: c.id, status: c.status, durationSec: c.durationSec },
  };
}

// ── messenger messages ──
export type MessageRow = { id: string; channel: string; direction: string; text: string; fileName: string | null; status: string; createdAt: Date; deletedAt?: Date | null };
const CH: Record<string, string> = { telegram: "Telegram", whatsapp: "WhatsApp", instagram: "Instagram" };
export function messageItem(m: MessageRow): FeedItem {
  const dir = m.direction === "out" ? "out" : "in";
  const body = m.deletedAt ? "повідомлення видалено" : m.text.trim() || (m.fileName ? `[файл] ${m.fileName}` : "[файл]");
  return {
    id: `m:${m.id}`, kind: "message", at: m.createdAt.toISOString(), title: `${CH[m.channel] ?? m.channel} · ${dir === "in" ? "клієнт" : "ми"}`,
    text: body.length > 300 ? `${body.slice(0, 300)}…` : body, meta: { direction: dir, channel: m.channel, status: m.status },
  };
}

// ── КП: views grouped by visit (sid), clicks one by one ──
export type KpEvRow = { id: string; kind: string; slide: number | null; sec: number | null; target: string | null; device: string | null; sid: string | null; at: Date };
const CONTACT_TARGETS = new Set(["discuss", "phone", "telegram", "whatsapp"]);
export function kpItems(ev: KpEvRow[], totalSlides: number): FeedItem[] {
  const out: FeedItem[] = [];
  const visits = new Map<string, { at: Date; maxSlide: number; sec: number; device: string | null }>();
  for (const e of [...ev].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    if (e.kind === "click" && e.target) {
      const label = CLICK_LABEL[e.target] ?? e.target;
      out.push(CONTACT_TARGETS.has(e.target)
        ? { id: `k:${e.id}`, kind: "contact", at: e.at.toISOString(), title: "Клієнт натиснув у КП", text: label }
        : { id: `k:${e.id}`, kind: "kp", at: e.at.toISOString(), title: "Клік у КП", text: label });
      continue;
    }
    const key = e.sid || e.id;
    const v = visits.get(key);
    if (!v) visits.set(key, { at: e.at, maxSlide: e.slide ?? (e.kind === "open" ? 1 : 0), sec: e.sec ?? 0, device: e.device });
    else { v.maxSlide = Math.max(v.maxSlide, e.slide ?? 0); v.sec += e.sec ?? 0; }
  }
  for (const [sid, v] of visits) {
    const parts = [`догорнув до слайда ${Math.max(1, v.maxSlide)} з ${totalSlides}`, ...(v.sec ? [`${v.sec < 60 ? `${v.sec} с` : `${Math.round(v.sec / 60)} хв`}`] : []), v.device === "mobile" ? "з телефона" : "з компʼютера"];
    out.push({ id: `kv:${sid}`, kind: "kp", at: v.at.toISOString(), title: "Переглянув КП", text: parts.join(", ") });
  }
  return out;
}

/** newest first; kinds = the filter (empty = everything) */
export function mergeFeed(items: FeedItem[], kinds: FeedKind[] = []): FeedItem[] {
  const want = kinds.length ? new Set(kinds) : null;
  return items.filter((i) => !want || want.has(i.kind)).sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}
export function parseFeedKinds(v: string | null | undefined): FeedKind[] {
  return (v ?? "").split(",").map((s) => s.trim()).filter((s): s is FeedKind => (FEED_KINDS as readonly string[]).includes(s));
}
