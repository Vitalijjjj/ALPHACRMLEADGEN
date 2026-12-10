"use client";

import { useParams } from "next/navigation";
import PaidTypeView from "@/components/ads/PaidTypeView";

// «Платний трафік» → one traffic type (/ads/таргет, /ads/автопрозвон, /ads/контекст)
export default function PaidTypePage() {
  const { type } = useParams<{ type: string }>();
  return <PaidTypeView key={type} typeName={decodeURIComponent(type)} />;
}
