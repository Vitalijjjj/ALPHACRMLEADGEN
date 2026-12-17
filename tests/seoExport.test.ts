// SEO export CSV (pure): columns, deltas, no contacts; the key groups the owner asked for (2026-12-17).
import { test } from "node:test";
import assert from "node:assert/strict";
import { isPersonalQuery, pagesCsv, queriesCsv, normKey } from "@/lib/seo";
import { SEO_KEY_ADDITIONS } from "@/lib/seoSeed";

test("queries CSV: header, formatting, deltas", () => {
  const csv = queriesCsv([{ query: "розробка сайтів", page: "https://www.alphadigitalua.com/", country: "ukr", device: "MOBILE", clicks: 2, impressions: 40, ctr: 0.05, position: 7.26, positionChange: 1.5, impressionsChange: -3 }]);
  const [head, row] = csv.replace(/^﻿/, "").trim().split("\n");
  assert.equal(head, "Запит,Сторінка,Країна,Пристрій,Кліки,Покази,\"CTR, %\",Позиція,Зміна позиції (+ = вище),Зміна показів");
  assert.equal(row, "розробка сайтів,https://www.alphadigitalua.com/,Україна,Телефон,2,40,5.00,7.3,1.5,-3");
  assert.ok(csv.startsWith("﻿"));
});

test("pages CSV: no previous period → empty position change", () => {
  const [, row] = pagesCsv([{ page: "https://www.alphadigitalua.com/shop", clicks: 0, impressions: 5, ctr: 0, position: 12, positionChange: null, impressionsChange: 5 }]).trim().split("\n");
  assert.equal(row, "https://www.alphadigitalua.com/shop,0,5,0.00,12.0,,5");
});

test("contacts are never exported", () => {
  assert.ok(isPersonalQuery("ivan.petrenko@gmail.com"));
  assert.ok(isPersonalQuery("+380 67 123 45 67"));
  assert.ok(isPersonalQuery("0671234567 сайт"));
  for (const q of ["розробка сайтів", "сайт за 3 дні", "сайт 2025 2026", "website in 3 days"]) assert.equal(isPersonalQuery(q), false, q);
});

test("key groups: the owner's queries", () => {
  const g = (n: string) => SEO_KEY_ADDITIONS.find((a) => a.name === n)!;
  assert.deepEqual(g("Розробка сайтів").keys.map(normKey), ["створення сайтів", "створення сайту", "розробка сайту", "розробка сайтів під ключ", "создание сайтов", "разработка сайтов"]);
  assert.equal(g("Інтернет-магазин").page, "/shop");
  assert.deepEqual(g("Інтернет-магазин").keys, ["замовити інтернет магазин", "розробка інтернет магазину", "заказать интернет магазин", "интернет магазин под ключ"]);
  assert.ok(g("Лендінг").keys.length >= 3 && g("Корпоративний сайт").keys.length >= 3);
  for (const a of SEO_KEY_ADDITIONS) for (const k of a.keys) assert.equal(normKey(k), k, k);
});
