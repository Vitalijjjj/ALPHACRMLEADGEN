// Block 7 (night 17.12): a simpler lead card (pure).
//  · «Коментар» is no longer a separate field: its text lives in the comment feed (Activity NOTE). Old texts are moved by
//    scripts/comment-to-feed.ts (dry run by default); the Lead.comment column stays (nothing is deleted).
//  · «Джерело» is hidden from the card — «Звідки» (the channel) is the one visible field; the source still drives reports / CPL.
//    For NEW leads (customFields.src_auto, set by the intake) the source follows the channel; old leads keep theirs.
import type { ChannelInfo } from "@/lib/leadChannel";

/** built-in card fields that new funnels do not get (a live base keeps its stored fields — the owner removes them in Settings) */
export const HIDDEN_BY_DEFAULT = new Set(["heardFrom", "geo", "comment", "source"]);
/** built-in fields the card never draws any more (their data stays; «Звідки» and the comment feed replace them) */
export const NOT_DRAWN = new Set(["comment", "source"]);

/** the mark the intake puts on a new lead: its «Джерело» may follow the channel */
export const SRC_AUTO = "src_auto";
export const isSrcAuto = (cf: unknown) => !!cf && typeof cf === "object" && (cf as Record<string, unknown>)[SRC_AUTO] === "1";

/** channel → «Джерело»; null = keep the current one (no answer yet, or a lead with no marks at all) */
export function sourceFromChannel(c: Pick<ChannelInfo, "channel" | "certainty">): string | null {
  if (c.certainty === "pending" || c.certainty === "source") return null; // «З джерела» came FROM the source — never back into it
  if (c.channel === "Google Ads") return "Контекст";
  if (c.channel === "Meta (Таргет)") return "Таргет";
  if (c.channel === "Органіка / реферал") return "Органіка";
  if (c.channel === "Прямий / невідомо") return c.certainty === "unknown" ? null : "Прямий";
  return null;
}

/** «Звідки» set by hand → «Джерело» (any channel, the manager decided) */
export function sourceFromManual(channel: string): string | null {
  return sourceFromChannel({ channel: channel as ChannelInfo["channel"], certainty: "manual" });
}

/** the moved «Коментар» in the feed */
export const MOVED_NOTE_PREFIX = "З поля «Коментар»:";
export const movedNote = (text: string) => `${MOVED_NOTE_PREFIX}\n${text.trim()}`;

export type CommentLead = { id: string; number: number; comment: string | null; createdAt: Date; submittedAt: Date | null; notes: string[] };
export type CommentMove = { leadId: string; number: number; at: Date; content: string };

/** which leads get a feed note (idempotent: a lead whose feed already has this text — moved or the same plain text — is skipped) */
export function planCommentMoves(leads: CommentLead[]): { moves: CommentMove[]; already: number; empty: number } {
  const moves: CommentMove[] = [];
  let already = 0, empty = 0;
  for (const l of leads) {
    const text = (l.comment ?? "").trim();
    if (!text) { empty++; continue; }
    const content = movedNote(text);
    if (l.notes.some((n) => n.trim() === content || n.trim() === text)) { already++; continue; }
    moves.push({ leadId: l.id, number: l.number, at: l.submittedAt ?? l.createdAt, content });
  }
  return { moves, already, empty };
}
