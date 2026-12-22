import { test } from "node:test";
import assert from "node:assert/strict";
import { webhookKeyOk, webhookSecrets } from "@/lib/webhookAuth";

test("webhook key: either the site key or the Meta poller key; wrong / empty / unset never pass", () => {
  const site = "s".repeat(32), meta = "m".repeat(48);
  const env = { LEAD_WEBHOOK_SECRET: site, LEAD_WEBHOOK_SECRET_META: ` ${meta}\n` };
  assert.equal(webhookKeyOk(site, webhookSecrets(env)), true);
  assert.equal(webhookKeyOk(meta, webhookSecrets(env)), true);
  assert.equal(webhookKeyOk("x".repeat(48), webhookSecrets(env)), false);
  assert.equal(webhookKeyOk(site.slice(1), webhookSecrets(env)), false);
  assert.equal(webhookKeyOk("", webhookSecrets(env)), false);
  // only the site key set (today's prod before the new variable) → the site still works, the Meta key fails
  assert.equal(webhookKeyOk(site, webhookSecrets({ LEAD_WEBHOOK_SECRET: site })), true);
  assert.equal(webhookKeyOk(meta, webhookSecrets({ LEAD_WEBHOOK_SECRET: site })), false);
  // nothing set → nobody, not even an empty key
  assert.equal(webhookKeyOk("", webhookSecrets({})), false);
  assert.equal(webhookKeyOk("", webhookSecrets({ LEAD_WEBHOOK_SECRET: " ", LEAD_WEBHOOK_SECRET_META: "" })), false);
});
