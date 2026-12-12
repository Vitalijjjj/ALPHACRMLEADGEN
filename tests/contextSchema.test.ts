import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { CONTEXT_MIGRATIONS, splitSql } from "@/lib/contextSchema";

for (const m of CONTEXT_MIGRATIONS) {
  test(`${m.name}: lazy SQL = migration.sql, only new tables, idempotent`, () => {
    assert.equal(m.sql, readFileSync(`prisma/migrations/${m.name}/migration.sql`, "utf8"));
    const stmts = splitSql(m.sql);
    assert.ok(stmts.length >= 2);
    for (const stmt of stmts) {
      assert.match(stmt, /^CREATE (TABLE|INDEX) IF NOT EXISTS "/, stmt.slice(0, 60));
      // a new table may only point at "Lead" with a cascading foreign key (that changes nothing in "Lead")
      const s = stmt.replace(/REFERENCES "Lead"\("id"\) ON DELETE CASCADE ON UPDATE CASCADE/g, "");
      assert.doesNotMatch(s, /\b(ALTER|DROP|DELETE|UPDATE|INSERT|TRUNCATE)\b/i);
      assert.doesNotMatch(s, /"(Lead|Transaction|Ga4Daily|AdDaily)"/); // never touches existing tables
    }
  });
}
