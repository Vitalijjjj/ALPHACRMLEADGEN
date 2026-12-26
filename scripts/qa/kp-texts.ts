// Usage: npx -y tsx --tsconfig tsconfig.json scripts/qa/kp-texts.ts
// Checks the client text of the 5 demo КП (tests/fixtures/kpDemos.ts, made-up data): glued words, missing spaces, cut phrases,
// internal notes, jargon, descriptions from a small letter. Prints the issues and exits 1 when there are any.
import { buildSlides, deckOf } from "@/lib/kpDeck";
import { checkSentence, checkText, textNodes, type TextIssue } from "@/lib/kpTextQa";
import { KP_DEMOS } from "../../tests/fixtures/kpDemos";
import SITE from "@/lib/kpSiteData.json";
// the site's case names are brands as the client wrote them («ShoSho Trip»)
const CASE_NAMES = SITE.cases.map((c) => c.name);

export function demoIssues(): Record<string, TextIssue[]> {
  const res: Record<string, TextIssue[]> = {};
  for (const [name, d] of Object.entries(KP_DEMOS)) {
    const input = { ...d, slug: "D".repeat(40), date: new Date("2026-12-26T10:00:00Z") };
    const issues: TextIssue[] = [];
    for (const s of buildSlides(input, { mode: "site" })) for (const t of textNodes(s.html + (s.foot ?? ""))) issues.push(...checkText(s.id, t, [d.lead.projectName ?? "", d.lead.name ?? "", ...CASE_NAMES]));
    for (const s of deckOf(input).slides) {
      if (!["idea", "structure", "pages", "feature", "later"].includes(s.type)) continue;
      if (s.data.text) issues.push(...checkSentence(s.id, s.data.text));
      for (const x of s.data.items ?? []) if (x.d) issues.push(...checkSentence(s.id, x.d));
    }
    res[name] = issues;
  }
  return res;
}

if (process.argv[1]?.endsWith("kp-texts.ts")) {
  const res = demoIssues();
  let n = 0;
  for (const [name, list] of Object.entries(res)) {
    console.log(`${list.length ? "❌" : "✅"} ${name}: ${list.length}`);
    for (const x of list) console.log(`   ${x.kind} · ${x.slide} · ${x.text}`);
    n += list.length;
  }
  process.exit(n ? 1 : 0);
}
