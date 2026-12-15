// «Перенести бюджет у суму» for leads that are already in the CRM. Preview first, apply only after the owner confirms.
// A lead is taken when it has a «Бюджет», has NO «Сума» and has no «Бюджет з форми: …» history entry yet (that entry = processed;
// the webhook writes it for new leads). One number WITH a currency → «Сума» + entry; anything else → entry only. Nothing is deleted:
// Lead.budget stays as it is. Running it again changes nothing (idempotent); two runs at once are serialised by an advisory lock.
import { db } from "@/lib/db";
import { BUDGET_NOTE_PREFIX, budgetNote, parseBudget, type BudgetParse, type BudgetPreview } from "@/lib/budgetAmount";


type Row = { id: string; budget: string; amount: number | null };

async function candidates(client: Pick<typeof db, "$queryRaw"> = db): Promise<{ all: Row[]; processed: Set<string> }> {
  const all = await client.$queryRaw<Row[]>`
    SELECT "id", "budget", "amount" FROM "Lead" WHERE "budget" IS NOT NULL AND btrim("budget") <> ''`;
  const done = await client.$queryRaw<{ leadId: string }[]>`
    SELECT DISTINCT "leadId" FROM "Activity" WHERE "type" = 'NOTE' AND "leadId" IS NOT NULL AND "content" LIKE ${BUDGET_NOTE_PREFIX + "%"}`;
  return { all, processed: new Set(done.map((d) => d.leadId)) };
}

function classify(all: Row[], processed: Set<string>) {
  const p: BudgetPreview = { withBudget: all.length, hasAmount: 0, done: 0, move: 0, noCurrency: 0, range: 0, text: 0, examples: { move: [], noCurrency: [], range: [], text: [] } };
  const todo: { row: Row; parsed: BudgetParse }[] = [];
  for (const row of all) {
    if (row.amount != null) { p.hasAmount++; continue; }
    if (processed.has(row.id)) { p.done++; continue; }
    const parsed = parseBudget(row.budget);
    const key = parsed.kind === "single" ? "move" : parsed.kind === "nocurrency" ? "noCurrency" : parsed.kind;
    p[key]++;
    const ex = p.examples[key];
    const t = row.budget.trim().slice(0, 40);
    if (ex.length < 5 && !ex.includes(t)) ex.push(t);
    todo.push({ row, parsed });
  }
  return { preview: p, todo };
}

export async function budgetPreview(): Promise<BudgetPreview> {
  const { all, processed } = await candidates();
  return classify(all, processed).preview;
}

/** Applies the preview. Returns what was done (the same shape; a second run → move = noCurrency = range = text = 0). */
export async function applyBudgetToAmount(now = new Date()): Promise<BudgetPreview> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('crm:budget-to-amount'))`;
    const { all, processed } = await candidates(tx);
    const { preview, todo } = classify(all, processed);
    // «Сума» only while it is still empty (a manager could have typed one in the meantime) — grouped by value, RETURNING the moved ids
    const groups = new Map<string, { amount: number; currency: string; ids: string[] }>();
    for (const { row, parsed } of todo) {
      if (parsed.kind !== "single") continue;
      const k = `${parsed.amount}|${parsed.currency}`;
      const g = groups.get(k) ?? { amount: parsed.amount, currency: parsed.currency, ids: [] };
      g.ids.push(row.id);
      groups.set(k, g);
    }
    const moved = new Set<string>();
    for (const g of groups.values()) {
      const r = await tx.$queryRaw<{ id: string }[]>`
        UPDATE "Lead" SET "amount" = ${g.amount}, "currency" = ${g.currency}, "updatedAt" = ${now}
        WHERE "id" = ANY(${g.ids}) AND "amount" IS NULL RETURNING "id"`;
      for (const x of r) moved.add(x.id);
    }
    const notes = [];
    for (const { row, parsed } of todo) {
      if (parsed.kind === "single" && !moved.has(row.id)) { preview.move--; preview.hasAmount++; continue; }
      notes.push({ leadId: row.id, type: "NOTE" as const, content: budgetNote(row.budget, parsed, parsed.kind === "single"), createdAt: now });
    }
    for (let i = 0; i < notes.length; i += 500) await tx.activity.createMany({ data: notes.slice(i, i + 500) });
    return preview;
  }, { timeout: 120_000, maxWait: 10_000 });
}
