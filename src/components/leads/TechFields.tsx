"use client";

import { useState } from "react";
import { ChevronDown, Cpu } from "lucide-react";
import { INTAKE_LABEL, LEAD_DATE, LEAD_TIME, TECH_FIELDS, leadMoment } from "@/lib/leadIntake";

const inp =
  "px-2 py-1 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-sm text-[var(--text)] outline-none focus:border-[var(--accent)] [color-scheme:dark]";

// «Технічне» in the lead card: request date / time (Kyiv, editable — compared with GA4 / Facebook by day and hour)
// and where the lead came from (ad / campaign IDs, UTM, gclid…). Collapsed by default.
export default function TechFields({
  lead, canEdit, onSave,
}: {
  lead: { createdAt: string; customFields: Record<string, unknown> | null };
  canEdit: boolean;
  onSave: (id: string, v: unknown) => void;
}) {
  const [open, setOpen] = useState(false);
  const cf = lead.customFields ?? {};
  const m = leadMoment(lead);
  const rows = TECH_FIELDS.map((f) => ({ ...f, v: String(cf[f.key] ?? "") })).filter((r) => r.v);
  const via = cf.intake ? INTAKE_LABEL[String(cf.intake)] ?? String(cf.intake) : "Вручну";

  return (
    <section className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-2.5">
      <button onClick={() => setOpen(!open)} className="w-full flex items-center gap-2 cursor-pointer text-left">
        <Cpu size={13} className="text-[var(--text-dim)]" />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Технічне</span>
        <span className="text-xs text-[var(--text-dim)] truncate">
          {m.date.split("-").reverse().join(".")} · {m.time} · {via}
        </span>
        <ChevronDown size={14} className={`ml-auto text-[var(--text-dim)] transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="mt-2 pt-2 border-t border-white/[0.05] space-y-2">
          <div className="flex flex-wrap gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] uppercase tracking-wide text-[var(--text-dim)]">Дата заявки</span>
              <input type="date" className={inp} disabled={!canEdit} defaultValue={m.date} key={`d${m.date}`}
                onChange={(e) => /^\d{4}-\d{2}-\d{2}$/.test(e.target.value) && onSave(LEAD_DATE, e.target.value)} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] uppercase tracking-wide text-[var(--text-dim)]">Час заявки</span>
              <input type="time" className={inp} disabled={!canEdit} defaultValue={m.time} key={`t${m.time}`}
                onBlur={(e) => /^\d{2}:\d{2}$/.test(e.target.value) && e.target.value !== m.time && onSave(LEAD_TIME, e.target.value)} />
            </label>
          </div>
          <div className="text-[11px] text-[var(--text-dim)]">За Києвом. По них CRM зводить ліди з Google Analytics і Facebook по днях і годинах.</div>
          {rows.length > 0 && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              {rows.map((r) => (
                <div key={r.key} className="contents">
                  <dt className="text-[var(--text-dim)]">{r.label}</dt>
                  <dd className="text-[var(--text-muted)] font-mono break-all select-all">{r.key === "intake" ? INTAKE_LABEL[r.v] ?? r.v : r.v}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </section>
  );
}
