"use client";

import { useQuery } from "@tanstack/react-query";
import type { KpLang } from "@/lib/kpLabels";

// The lead's published КП link + «Мова КП» — for {посилання на КП} in message templates. Same cache as the «КП» tab.
export function useKpLink(leadId: string | null | undefined, enabled = true): { url: string | null; lang: KpLang | null; loading: boolean } {
  const q = useQuery({
    queryKey: ["lead-kp", leadId],
    enabled: !!leadId && enabled,
    staleTime: 30_000,
    queryFn: async (): Promise<{ kp: { status: string; url: string | null; expired: boolean } | null; lang: { lang: KpLang } | null }> => {
      const r = await fetch(`/api/leads/${leadId}/kp`);
      if (!r.ok) return { kp: null, lang: null };
      return r.json();
    },
  });
  const kp = q.data?.kp;
  return { url: kp?.status === "published" && !kp.expired ? kp.url : null, lang: q.data?.lang?.lang ?? null, loading: q.isLoading };
}
