import { test } from "node:test";
import assert from "node:assert/strict";
import { isLocalDbUrl, newTablesAllowed } from "../src/lib/devDbGuard";

test("isLocalDbUrl: лише локальні / docker-адреси", () => {
  for (const u of ["postgresql://u@localhost:5432/crm_chat_test", "postgresql://u@127.0.0.1/x", "postgres://u@[::1]:5432/x",
    "postgresql://u@host.docker.internal:5432/x", "postgresql://u@postgres:5432/x", "postgresql://u@db/x"]) assert.equal(isLocalDbUrl(u), true, u);
  for (const u of ["postgresql://u@ep-cool-1.eu-central-1.aws.neon.tech/neondb?sslmode=require", "postgresql://u@10.0.0.5/x",
    "postgresql://u@db.example.com/x", "", undefined, "not a url"]) assert.equal(isLocalDbUrl(u), false, String(u));
});

test("newTablesAllowed: production — так; dev / test — лише з локальною базою", () => {
  const neon = "postgresql://u@ep-x.neon.tech/neondb";
  assert.equal(newTablesAllowed({ NODE_ENV: "production", DATABASE_URL: neon }), true);
  assert.equal(newTablesAllowed({ NODE_ENV: "development", DATABASE_URL: neon }), false);
  assert.equal(newTablesAllowed({ NODE_ENV: "test", DATABASE_URL: neon }), false);
  assert.equal(newTablesAllowed({ NODE_ENV: "development", DATABASE_URL: "postgresql://u@localhost/crm_chat_test" }), true);
  assert.equal(newTablesAllowed({ NODE_ENV: "development" }), false);
});
