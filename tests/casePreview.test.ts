// Block 8 (night 17.12): «Кейси» previews — only public site addresses may go to mShots; placeholder answers are not real shots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { publicSiteUrl, mshotsUrl, isRealShot, previewSrc } from "@/lib/casePreview";

test("publicSiteUrl: public http(s) sites only", () => {
  assert.equal(publicSiteUrl("barber.com.ua"), "https://barber.com.ua/");
  assert.equal(publicSiteUrl("https://site.com/case#x"), "https://site.com/case");
  for (const bad of ["localhost:3000", "http://127.0.0.1/", "https://user:pw@site.com", "ftp://site.com", "https://site.com:8443", "intranet", "http://db.internal/"]) assert.equal(publicSiteUrl(bad), null, bad);
});

test("mShots address carries only the site address; our <img> goes to our own route", () => {
  assert.equal(mshotsUrl("https://site.com/"), "https://s.wordpress.com/mshots/v1/https%3A%2F%2Fsite.com%2F?w=600&h=450");
  assert.equal(previewSrc("https://site.com/", 5), "/api/cases/preview?url=https%3A%2F%2Fsite.com%2F&v=5");
  assert.ok(isRealShot("image/jpeg", 40_000));
  assert.ok(!isRealShot("image/gif", 40_000)); // «generating» placeholder
  assert.ok(!isRealShot("image/jpeg", 300));
});
