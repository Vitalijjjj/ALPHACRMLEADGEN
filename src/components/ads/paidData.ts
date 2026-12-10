"use client";

import { useQuery } from "@tanstack/react-query";
import { periodOf, periodRange } from "@/lib/finance";
import type { PeriodValue } from "@/components/finance/PeriodPicker";
import type { PaidMetrics, PaidReport } from "@/lib/paidTraffic";

export const PAID_KEY = "ads-paid";

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** picker value → inclusive dates (calendar months: startDay = 1) */
export function datesOf(v: PeriodValue): { from: string; to: string } {
  if (v.mode === "range") return { from: v.from, to: v.to };
  if (v.mode === "all") return { from: "2020-01-01", to: ymd(new Date()) };
  const r = periodRange(v.p, 1);
  return { from: ymd(r.from), to: ymd(new Date(r.to.getTime() - 86_400_000)) };
}
export const thisMonth = (): PeriodValue => ({ mode: "period", p: periodOf(new Date(), 1) });

export function usePaidReport(type: string, from: string, to: string) {
  return useQuery({
    queryKey: [PAID_KEY, type, from, to],
    queryFn: async (): Promise<PaidReport> => {
      const res = await fetch(`/api/ads/paid?type=${encodeURIComponent(type)}&from=${from}&to=${to}`);
      if (!res.ok) throw new Error(res.status === 404 ? "Такого типу трафіку немає" : String(res.status));
      return res.json();
    },
    placeholderData: (prev) => (prev?.type.name.toLowerCase() === type.toLowerCase() ? prev : undefined),
  });
}

export function usePaidSummary(from: string, to: string) {
  return useQuery({
    queryKey: [PAID_KEY, "summary", from, to],
    queryFn: async (): Promise<{ types: { name: string; color: string; total: PaidMetrics; alerts: number }[] }> => {
      const res = await fetch(`/api/ads/paid/summary?from=${from}&to=${to}`);
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
    placeholderData: (prev) => prev,
  });
}
