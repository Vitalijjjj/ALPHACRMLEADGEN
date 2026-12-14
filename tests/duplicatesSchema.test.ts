import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { DUPLICATES_MIGRATIONS } from "@/lib/duplicatesSchema";
import { splitSql } from "@/lib/contextSchema";

for (const m of DUPLICATES_MIGRATIONS) {
  test(`${m.name}: lazy SQL = migration.sql, ONLY new tables / indexes, idempotent`, () => {
    assert.equal(m.sql, readFileSync(`prisma/migrations/${m.name}/migration.sql`, "utf8"));
    const stmts = splitSql(m.sql);
    assert.ok(stmts.length >= 10);
    for (const stmt of stmts) {
      assert.match(stmt, /^CREATE (UNIQUE )?(TABLE|INDEX) IF NOT EXISTS "/, stmt.slice(0, 60));
      assert.doesNotMatch(stmt.replace(/ON (DELETE|UPDATE) CASCADE/g, ""), /\b(ALTER|DROP|DELETE|UPDATE|TRUNCATE)\b/i); // only FK actions may mention DELETE / UPDATE
    }
    // the four new tables, and no CREATE of an existing one
    const tables = stmts.filter((s) => /^CREATE TABLE/.test(s)).map((s) => /"(\w+)"/.exec(s)![1]);
    assert.deepEqual(tables, ["LeadInquiry", "InquiryAttribution", "LeadRelation", "LeadDupLog"]);
  });
}
