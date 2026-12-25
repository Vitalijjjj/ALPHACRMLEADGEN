"use client";

import { MessageCircle } from "lucide-react";
import { unreadLabel } from "@/components/chat/useChatUnread";

// «N непрочитаних» на картці ліда в списку / канбані
export default function UnreadBadge({ n, className = "" }: { n?: number; className?: string }) {
  if (!n) return null;
  return (
    <span title={`Непрочитаних повідомлень від клієнта: ${n}`} aria-label={`Непрочитаних повідомлень: ${n}`}
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--accent)] px-1.5 h-4 text-[10px] font-semibold leading-none text-black ${className}`}>
      <MessageCircle size={9} strokeWidth={2.5} />{unreadLabel(n)}
    </span>
  );
}
