// Snapshot of the site data the КП uses (cases, reviews, stats) → src/lib/kpSiteData.json. Run after the site's cases / reviews change:
//   node scripts/kp-site-data.mjs ~/projects/website_alpha/ourpr
// Only public data of the site; nothing is invented — the КП takes facts only from here and from the lead's confirmed fields.
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const site = process.argv[2];
if (!site) { console.error("node scripts/kp-site-data.mjs <шлях до сайту>"); process.exit(1); }
const { CASES } = await import(pathToFileURL(join(site, "src/data/pages/cases.js")).href);
const reviews = JSON.parse(readFileSync(join(site, "src/data/reviews.json"), "utf8"));
const stats = JSON.parse(readFileSync(join(site, "src/data/stats.json"), "utf8"));
const out = {
  generatedFrom: "website_alpha: src/data/pages/cases.js, src/data/reviews.json, src/data/stats.json",
  stats: { sitesTotal: stats.sitesTotal, sitesPeriod: stats.sitesPeriod, since: stats.since },
  cases: Object.values(CASES).filter((c) => !c.dead).map((c) => ({ name: c.name, href: c.href, label: c.label, type: c.type, niche: c.niche, desc: c.desc, img: c.img, img480: c.img480 ?? c.img })),
  reviews: reviews.map((r) => ({ name: r.name, date: r.date, rating: r.rating, text: r.text, source: r.source })),
  // public prices of the site (/prices): only these two are «від …»; landing / corporate / shop prices are named after the brief
  prices: [{ type: "Сайт-візитка", from: 200 }, { type: "Багатомовний сайт", from: 220 }],
  phone: "+380995626453",
};
const here = dirname(fileURLToPath(import.meta.url));
writeFileSync(join(here, "../src/lib/kpSiteData.json"), JSON.stringify(out, null, 1) + "\n");
console.log(`cases ${out.cases.length}, reviews ${out.reviews.length}`);
