import { TriangleAlert } from "lucide-react";
import { TEST_ENV_ERROR, newTablesAllowed } from "@/lib/devDbGuard";

// Server component: in dev with a non-local DATABASE_URL a red bar says why chat / КП / voice do not work (their tables are not created).
export default function TestEnvBanner() {
  if (newTablesAllowed()) return null;
  return (
    <div role="alert" className="flex items-start gap-2 border-b border-red-500/40 bg-red-950/80 px-4 py-2 text-sm text-red-100">
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-300" aria-hidden />
      <span>{TEST_ENV_ERROR}</span>
    </div>
  );
}
