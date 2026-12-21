// Names for the «Журнал змін» texts of operations (kept apart from auditLogServer: that one is used by the bot module too).
import { db } from "@/lib/db";
import type { TxNames } from "@/lib/auditLog";
import { getFinance } from "@/lib/financeServer";
import { projectTitle } from "@/lib/finance";

/** names for operation texts: accounts from the finance settings, deals by number / project name, sheet projects by name */
export async function txNames(leadIds: (string | null | undefined)[], projectIds: (string | null | undefined)[] = []): Promise<TxNames> {
  const fin = await getFinance();
  const ids = [...new Set(leadIds.filter((x): x is string => !!x))];
  const pids = [...new Set(projectIds.filter((x): x is string => !!x))];
  const leads = ids.length ? await db.lead.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, projectName: true } }) : [];
  const projects = pids.length ? await db.project.findMany({ where: { id: { in: pids } }, select: { id: true, name: true } }) : [];
  return {
    account: (id) => fin.accounts.find((a) => a.id === id)?.name ?? (id || "—"),
    lead: (id) => { const l = leads.find((x) => x.id === id); return l ? `${projectTitle(l)} (#${l.number})` : id ? "угода" : "—"; },
    project: (id) => projects.find((p) => p.id === id)?.name ?? (id ? "проєкт" : "—"),
  };
}
