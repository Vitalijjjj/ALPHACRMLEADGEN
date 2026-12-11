import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { CONTEXT_MIGRATIONS, splitSql } from "@/lib/contextSchema";

for (const m of CONTEXT_MIGRATIONS) {
  test(`${m.name}: lazy SQL = migration.sql, only new tables, idempotent`, () => {
    assert.equal(m.sql, readFileSync(`prisma/migrations/${m.name}/migration.sql`, "utf8"));
    const stmts = splitSql(m.sql);
    assert.ok(stmts.length >= 2);
    for (const s of stmts) {
      assert.match(s, /^CREATE (TABLE|INDEX) IF NOT EXISTS "/, s.slice(0, 60));
      assert.doesNotMatch(s, /\b(ALTER|DROP|DELETE|UPDATE|INSERT|TRUNCATE)\b/i);
      assert.doesNotMatch(s, /"(Lead|Transaction|Ga4Daily|AdDaily)"/); // never touches existing tables
    }
  });
}
