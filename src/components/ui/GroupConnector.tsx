import { Link2 } from "lucide-react";

// The «child of a group» marker — a vertical + horizontal line and a link icon. Used by every grouped list
// (cashflow: a withdrawal and its tax; leads: a lead and its related deals) so they look the same.
export const GROUP_WRAP = "my-1 rounded-xl bg-white/[0.015] ring-1 ring-white/[0.04]";

export function Connector({ last }: { last?: boolean }) {
  return (
    <span className="relative h-full min-h-[28px] flex items-center pl-3">
      <span className={`absolute left-3 top-0 w-px bg-white/[0.12] ${last ? "h-1/2" : "h-full"}`} />
      <span className="absolute left-3 top-1/2 w-3 h-px bg-white/[0.12]" />
      <Link2 size={11} className="ml-5 text-[var(--text-dim)]" />
    </span>
  );
}
