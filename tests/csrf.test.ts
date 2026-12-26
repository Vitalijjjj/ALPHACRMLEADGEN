// CSRF-замок API: записи з чужих сайтів — 403; свої сторінки, сервери без Origin і читання — проходять.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appHosts, crossSiteWrite } from "@/lib/csrf";

const H = (method: string, origin: string | null, secFetchSite: string | null = null, host = "crm.example.com") => ({ method, origin, secFetchSite, host });

test("чужий сайт не може змінювати", () => {
  assert.equal(crossSiteWrite(H("POST", "https://evil.example")), true);
  assert.equal(crossSiteWrite(H("DELETE", "https://crm.example.com.evil.example")), true);
  assert.equal(crossSiteWrite(H("PATCH", null, "cross-site")), true, "Sec-Fetch-Site alone");
  assert.equal(crossSiteWrite(H("POST", "null")), true, "sandboxed origin");
  assert.equal(crossSiteWrite(H("POST", "not a url")), true);
});

test("свої сторінки, сервери й читання проходять", () => {
  assert.equal(crossSiteWrite(H("POST", "https://crm.example.com", "same-origin")), false);
  assert.equal(crossSiteWrite(H("POST", null)), false, "server to server (webhook, worker, kp-track.php)");
  assert.equal(crossSiteWrite(H("GET", "https://evil.example", "cross-site")), false, "reads are not CSRF");
  assert.equal(crossSiteWrite(H("POST", "http://localhost:3002", "same-origin", "localhost:3002")), false);
  assert.equal(crossSiteWrite(H("POST", "https://crm.example.com", null, "internal:3000"), ["crm.example.com"]), false, "behind a proxy: APP_URL host");
});

test("appHosts бере хости з APP_URL / NEXTAUTH_URL / AUTH_URL", () => {
  assert.deepEqual(appHosts({ APP_URL: "https://crm.example.com/x", NEXTAUTH_URL: "http://localhost:3002", AUTH_URL: "bad" }), ["crm.example.com", "localhost:3002"]);
});
