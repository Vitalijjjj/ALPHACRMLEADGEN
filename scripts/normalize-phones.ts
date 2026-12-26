// Phones of EXISTING leads → E.164 (src/lib/phone.ts) + a duplicates report. Counts and masked numbers only — never names,
// full phones or usernames in the output.
//
//   npx tsx --tsconfig tsconfig.json scripts/normalize-phones.ts                 report (= --dry-run, read only)
//   npx tsx --tsconfig tsconfig.json scripts/normalize-phones.ts --apply [--out DIR] [--prod-confirmed]
//   npx tsx --tsconfig tsconfig.json scripts/normalize-phones.ts --rollback FILE [--prod-confirmed]
//
// --apply first writes a rollback file (lead id + the old value) to ~/Documents/AlphaDigital-AI/rollback/ (or --out), then
// changes a lead only if its phone is still the value read (a manager's edit in between wins). A field without a digit
// («немає») and a number whose country cannot be told keep their text / digits. No merge of duplicates — a report only.
// Against a non-local database --apply / --rollback need --prod-confirmed (after a backup, see RELEASE-STEPS-FOR-OWNER.md).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { db } from "@/lib/db";
import { maskE164, normalizePhoneField, toE164 } from "@/lib/phone";
import { normTelegram } from "@/lib/messenger/contacts";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const flag = (k: string) => process.argv.includes(k);
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "");
const dbName = (process.env.DATABASE_URL ?? "").replace(/\?.*$/, "").split("/").pop() ?? "?";
const normInsta = (v: string | null) => { const t = (v ?? "").trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").split(/[/?\s]/)[0].toLowerCase(); return /^[a-z0-9._]{2,30}$/.test(t) ? t : ""; };

export interface Plan { id: string; from: string; to: string }
export interface Report {
  total: number; withPhone: number; unchanged: number; change: number; noDigits: number; unknownCountry: number;
  examples: string[]; plan: Plan[];
  dups: { phone: { groups: number; leads: number }; instagram: { groups: number; leads: number }; telegram: { groups: number; leads: number } };
}

export function buildReport(rows: { id: string; phone: string | null; instagram: string | null; telegram: string | null }[]): Report {
  const r: Report = { total: rows.length, withPhone: 0, unchanged: 0, change: 0, noDigits: 0, unknownCountry: 0, examples: [], plan: [],
    dups: { phone: { groups: 0, leads: 0 }, instagram: { groups: 0, leads: 0 }, telegram: { groups: 0, leads: 0 } } };
  const byPhone = new Map<string, Set<string>>(), byInsta = new Map<string, Set<string>>(), byTg = new Map<string, Set<string>>();
  const put = (m: Map<string, Set<string>>, k: string, id: string) => { if (!k) return; const s = m.get(k) ?? new Set<string>(); s.add(id); m.set(k, s); };
  for (const l of rows) {
    put(byInsta, normInsta(l.instagram), l.id);
    put(byTg, normTelegram(l.telegram), l.id);
    if (!l.phone?.trim()) continue;
    r.withPhone++;
    const to = normalizePhoneField(l.phone);
    if (!to) { r.noDigits++; continue; }
    for (const p of to.split(", ")) { if (!p.startsWith("+")) r.unknownCountry++; put(byPhone, toE164(p) ?? p, l.id); }
    if (to === l.phone) { r.unchanged++; continue; }
    r.change++;
    r.plan.push({ id: l.id, from: l.phone, to });
    if (r.examples.length < 5) r.examples.push(`${maskE164(l.phone.replace(/[^\d+]/g, ""))} → ${to.split(", ").map(maskE164).join(", ")}`);
  }
  const count = (m: Map<string, Set<string>>) => { let groups = 0, leads = 0; for (const s of m.values()) if (s.size > 1) { groups++; leads += s.size; } return { groups, leads }; };
  r.dups = { phone: count(byPhone), instagram: count(byInsta), telegram: count(byTg) };
  return r;
}

async function main() {
  const rollback = arg("--rollback");
  const apply = flag("--apply");
  if ((apply || rollback) && !local && !flag("--prod-confirmed")) throw new Error("Не локальна база: --apply / --rollback лише з --prod-confirmed (після бекапу)");

  if (rollback) {
    const items = JSON.parse(readFileSync(rollback, "utf8")) as Plan[];
    let back = 0;
    for (const it of items) back += await db.$executeRaw`UPDATE "Lead" SET "phone" = ${it.from} WHERE "id" = ${it.id} AND "phone" = ${it.to}`;
    console.log(`ROLLBACK · база ${dbName} · у файлі ${items.length} · повернуто ${back} (решту вже змінили після нормалізації — не чіпаю)`);
    return;
  }

  const rows = await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return tx.lead.findMany({ select: { id: true, phone: true, instagram: true, telegram: true } });
  });
  const r = buildReport(rows);
  console.log(`${apply ? "APPLY" : "DRY-RUN (лише читання, нічого не записано)"} · база ${dbName}`);
  console.log(`  лідів ${r.total} · з телефоном ${r.withPhone} · вже E.164 ${r.unchanged} · змінити ${r.change} · без цифр (лишаю як є) ${r.noDigits} · номерів з невідомою країною (лишаю цифри) ${r.unknownCountry}`);
  for (const e of r.examples) console.log(`    напр.: ${e}`);
  console.log(`  дублі (лише кількість, без злиття): за телефоном ${r.dups.phone.groups} груп / ${r.dups.phone.leads} лідів · Instagram ${r.dups.instagram.groups} / ${r.dups.instagram.leads} · Telegram ${r.dups.telegram.groups} / ${r.dups.telegram.leads}`);
  if (!apply || !r.plan.length) return;

  const dir = arg("--out") ?? join(homedir(), "Documents", "AlphaDigital-AI", "rollback");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `phones-e164-${dbName}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify(r.plan), { mode: 0o600 });
  let done = 0;
  for (let i = 0; i < r.plan.length; i += 200) {
    const part = r.plan.slice(i, i + 200);
    done += (await db.$transaction(part.map((p) => db.$executeRaw`UPDATE "Lead" SET "phone" = ${p.to} WHERE "id" = ${p.id} AND "phone" = ${p.from}`))).reduce((a, n) => a + n, 0);
  }
  console.log(`  змінено ${done} з ${r.plan.length} · файл відкату: ${file}`);
  console.log(`  відкат: npx tsx --tsconfig tsconfig.json scripts/normalize-phones.ts --rollback "${file}"`);
}

if (process.argv[1]?.endsWith("normalize-phones.ts")) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => db.$disconnect());
