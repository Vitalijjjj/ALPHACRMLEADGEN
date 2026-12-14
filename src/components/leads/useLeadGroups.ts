"use client";

import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import type { GEdge } from "@/lib/leadGroups";

export interface LeadGroupsData<L> {
  enabled: boolean;
  edges: GEdge[];
  meta: Record<string, { lastInquiryAt: string | null; repeats: number }>;
  /** members of the groups that did not pass the filter / search (a group is shown whole) */
  extra: L[];
}

const hash = (ids: string[]) => { let h = 5381; for (const id of ids) for (let i = 0; i < id.length; i++) h = ((h << 5) + h + id.charCodeAt(i)) | 0; return `${ids.length}:${h}`; };

/**
 * Groups of related leads for the list. The switch is on the server (Setting «leadDuplicates»): while it is off the answer is { enabled: false }
 * and the list stays exactly as it was — the hook then stops asking for a few minutes.
 */
export function useLeadGroups<L extends { id: string }>(leads: L[], funnel: string, active: boolean): LeadGroupsData<L> | null {
  const offUntil = useRef(0);
  const ids = leads.map((l) => l.id);
  const q = useQuery({
    queryKey: ["lead-groups", funnel, hash(ids)],
    enabled: active && ids.length > 0,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<LeadGroupsData<L>> => {
      if (Date.now() < offUntil.current) return { enabled: false, edges: [], meta: {}, extra: [] };
      const res = await fetch("/api/leads/groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, funnel }) });
      const data = res.ok ? await res.json() : { enabled: false };
      if (!data.enabled) { offUntil.current = Date.now() + 5 * 60_000; return { enabled: false, edges: [], meta: {}, extra: [] }; }
      return data as LeadGroupsData<L>;
    },
    placeholderData: (prev) => prev,
  });
  return q.data?.enabled ? q.data : null;
}
