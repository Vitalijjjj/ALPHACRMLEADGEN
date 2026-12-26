"use client";

import { useQuery } from "@tanstack/react-query";

export const CHAT_UNREAD_KEY = ["chat-unread"];
export type ChatUnread = { total: number; deals: Record<string, number> };

// unread client messages: the «Повідомлення» menu (total) and the lead cards (per lead) — one shared request, every 20 s
export function useChatUnread(enabled = true): ChatUnread {
  const q = useQuery({
    queryKey: CHAT_UNREAD_KEY,
    queryFn: async (): Promise<ChatUnread> => {
      const r = await fetch("/api/chat/unread");
      if (!r.ok) return { total: 0, deals: {} };
      return r.json();
    },
    enabled,
    refetchInterval: 20_000,
    staleTime: 10_000,
  });
  return q.data ?? { total: 0, deals: {} };
}

export function unreadLabel(n: number) { return n > 99 ? "99+" : String(n); }
