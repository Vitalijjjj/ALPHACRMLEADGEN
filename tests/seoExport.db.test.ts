// SEO export + key additions on a LOCAL throwaway database (docker postgres, name ends with _test; TRUNCATEs it). Opt-in: TEST_DB=1.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("export follows the filters; key additions only add", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const { ensureSeoSchema } = await import("@/lib/seoSchema");
  await ensureSeoSchema();
  await db.$executeRawUnsafe(`TRUNCATE "GscQueryDay", "GscPageDay", "GscDaily", "SeoKeyGroup", "SeoQuery" CASCADE`);
  // an old database: seeded before the additions, «Інтернет-магазин» missing, the owner hid «створення сайтів»
  const g = await db.seoKeyGroup.create({ data: { name: "Розробка сайтів", page: "/", sortOrder: 0, keys: { create: [{ query: "розробка сайтів", main: true }, { query: "створення сайтів", hidden: true }, { query: "замовити сайт" }] } } });
  await db.seoKeyGroup.create({ data: { name: "Лендінг", page: "/landing", sortOrder: 1, keys: { create: [{ query: "лендінг під ключ" }] } } });

  const d = (k: string) => new Date(`${k}T00:00:00Z`);
  const q = (date: string, query: string, country: string, device: string, clicks: number, impressions: number, position: number) => ({ date: d(date), query, country, device, clicks, impressions, position });
  await db.gscQueryDay.createMany({ data: [
    q("2026-12-10", "розробка сайтів", "ukr", "MOBILE", 2, 20, 6), // current
    q("2026-12-11", "розробка сайтів", "ukr", "MOBILE", 0, 20, 8),
    q("2026-12-03", "розробка сайтів", "ukr", "MOBILE", 0, 10, 10), // previous period
    q("2026-12-10", "розробка сайтів", "pol", "DESKTOP", 0, 5, 20), // another country
    q("2026-12-10", "alpha digital", "ukr", "MOBILE", 3, 3, 1), // brand
    q("2026-12-10", "сайт 0671234567", "ukr", "MOBILE", 0, 1, 3), // looks like a phone — dropped
  ] });
  await db.gscPageDay.createMany({ data: [
    { date: d("2026-12-10"), page: "https://www.alphadigitalua.com/", clicks: 5, impressions: 50, position: 5 },
    { date: d("2026-12-03"), page: "https://www.alphadigitalua.com/", clicks: 1, impressions: 30, position: 9 },
    { date: d("2026-12-10"), page: "https://www.alphadigitalua.com/shop", clicks: 0, impressions: 4, position: 30 },
  ] });

  const S = await import("@/lib/seoServer");
  const range = { from: "2026-12-08", to: "2026-12-14" };
  const pageOf = async () => new Map([["розробка сайтів", "https://www.alphadigitalua.com/"]]);
  const all = await S.seoExportQueries({ range, countries: [], devices: [], q: "", brand: "all" }, pageOf);
  assert.equal(all.pages, true);
  assert.deepEqual(all.rows.map((r) => `${r.query}|${r.country}|${r.device}`).sort(), ["alpha digital|ukr|MOBILE", "розробка сайтів|pol|DESKTOP", "розробка сайтів|ukr|MOBILE"]);
  const ua = await S.seoExportQueries({ range, countries: ["ukr"], devices: ["MOBILE"], q: "", brand: "nonbrand" }, pageOf);
  assert.equal(ua.rows.length, 1);
  const r = ua.rows[0];
  assert.deepEqual([r.query, r.page, r.clicks, r.impressions, r.position, r.positionChange, r.impressionsChange], ["розробка сайтів", "https://www.alphadigitalua.com/", 2, 40, 7, 3, 30]);
  assert.equal((await S.seoExportQueries({ range, countries: [], devices: [], q: "", brand: "brand" }, pageOf)).rows.map((x) => x.query).join(), "alpha digital");
  const noPages = await S.seoExportQueries({ range, countries: [], devices: ["DESKTOP"], q: "", brand: "all" }, async () => null);
  assert.deepEqual([noPages.pages, noPages.rows.length, noPages.rows[0].page], [false, 1, ""]);

  const pages = await S.seoExportPages({ range, countries: ["ukr"], devices: [], q: "", brand: "all" });
  assert.deepEqual(pages.map((p) => [p.page, p.clicks, p.positionChange, p.impressionsChange]), [
    ["https://www.alphadigitalua.com/", 5, 4, 20], ["https://www.alphadigitalua.com/shop", 0, null, 4],
  ]);

  // key additions ran inside ensureSeo: missing added, hidden stays hidden, the owner's keys kept, «Інтернет-магазин» created
  const groups = await db.seoKeyGroup.findMany({ include: { keys: true }, orderBy: { sortOrder: "asc" } });
  const keys = (n: string) => groups.find((x) => x.name === n)!.keys;
  const dev = keys("Розробка сайтів");
  assert.equal(dev.find((k) => k.query === "створення сайтів")!.hidden, true);
  assert.ok(dev.some((k) => k.query === "замовити сайт"));
  for (const k of ["створення сайту", "розробка сайту", "розробка сайтів під ключ", "создание сайтов", "разработка сайтов"]) assert.ok(dev.some((x) => x.query === k && !x.hidden), k);
  assert.equal(groups.find((x) => x.id === g.id)!.keys.filter((k) => k.main).length, 1);
  const shop = groups.find((x) => x.name === "Інтернет-магазин")!;
  assert.equal(shop.page, "/shop");
  assert.deepEqual(shop.keys.map((k) => k.query).sort(), ["заказать интернет магазин", "замовити інтернет магазин", "интернет магазин под ключ", "розробка інтернет магазину"].sort());
  assert.ok(keys("Лендінг").some((k) => k.query === "лендинг під ключ") && keys("Лендінг").some((k) => k.query === "лендінг під ключ"));
  assert.ok(groups.some((x) => x.name === "Корпоративний сайт"));

  // report: a group with no data → zero impressions in both periods (the page shows «немає показів»)
  const rep = await S.seoReport({ range, countries: ["ukr"], devices: [], q: "", brand: "all" });
  const block = rep.keys.find((b) => b.name === "Корпоративний сайт")!;
  assert.deepEqual([block.cur.impressions, block.prev.impressions, block.cur.position], [0, 0, null]);
});
