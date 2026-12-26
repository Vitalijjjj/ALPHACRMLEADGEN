// Usage: npx -y tsx --tsconfig tsconfig.json scripts/qa/kp-demo-render.ts <out dir>  — the 5 demo КП (made-up data) as HTML: print + preview; the NBU rate of the КП date
import { writeFileSync } from "node:fs";
import { renderKpHtml } from "@/lib/kpDeck";
import { nbuEur } from "@/lib/kpServer";
import { KP_DEMOS } from "../../tests/fixtures/kpDemos";
const out = process.argv[2];
(async () => {
const rate = await nbuEur(new Date("2026-12-26T10:00:00Z"));
console.log("rate", rate ? rate.date : "none");
for (const [name, d] of Object.entries(KP_DEMOS)) {
  const input = { ...d, slug: "D".repeat(40), date: new Date("2026-12-26T10:00:00Z") };
  writeFileSync(`${out}/${name}.print.html`, renderKpHtml(input, { mode: "print", ctx: { rate } }).replace(/<script>addEventListener[^<]*<\/script>/, ""));
  writeFileSync(`${out}/${name}.site.html`, renderKpHtml(input, { mode: "preview", ctx: { rate } }));
}
})();
