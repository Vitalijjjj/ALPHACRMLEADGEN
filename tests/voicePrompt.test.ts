// Whisper initial prompt: the studio's vocabulary + the client's first name and niche from the lead (CRM → browser → worker header).
import { test } from "node:test";
import assert from "node:assert/strict";
import { whisperHint } from "@/lib/voiceServer";
import { buildPrompt, parseHint, VOCAB_UK, NICHES_UK } from "../voice-worker/lib/prompt.mjs";

test("prompt: the whole vocabulary + client + niche; Polish / English calls get the brand names only", () => {
  const uk = buildPrompt({ name: "Олена Петренко", niche: "квіти" }, "uk");
  for (const w of ["AlphaDigital", "лендинг", "сайт-візитка", "багатомовний", "інтернет-магазин", "Telegram", "Instagram", "WhatsApp", "Viber", "телефон", "CRM", "SEO", "Google Ads", "домен", "хостинг", "КП"]) assert.ok(uk.includes(w), w);
  assert.ok(uk.endsWith("Клієнт: Олена. Ніша: квіти."), uk);
  assert.ok(buildPrompt({}, "uk").startsWith(`Розмова про сайт: ${VOCAB_UK}.`));
  const pl = buildPrompt({ name: "Anna", niche: "stomatologia" }, "pl");
  assert.ok(!/лендинг|телефон/.test(pl) && pl.includes("Klient: Anna.") && pl.includes("Google Ads"), pl);
  for (const w of ["будівельний", "будівництво", "ремонт", "стоматологія", "салон краси", "автошкола", "логістика", "нерухомість", "ресторан", "клініка"]) assert.ok(uk.includes(w), w);
  assert.ok(buildPrompt({}, "uk").includes(`Ніші: ${NICHES_UK}.`));
  assert.ok(!pl.includes("будівництво"), "niche words only for uk / ru calls");
  assert.ok(buildPrompt({ name: "Олена Петренко", niche: "квіти" }, "uk").length < 400, "short enough for whisper's prompt window");
});

test("hint: CRM → base64url header → worker; no placeholder names; garbage / control characters dropped", () => {
  const h = whisperHint({ name: "Олена Петренко", niche: "квіти" });
  assert.match(h, /^[A-Za-z0-9_-]+$/, "ASCII-only header");
  assert.deepEqual(parseHint(h), { name: "Олена", niche: "квіти" });
  assert.equal(whisperHint({ name: "Угода #12", niche: "" }), "");
  assert.equal(whisperHint(null), "");
  assert.deepEqual(parseHint(whisperHint({ name: "#5", niche: "стоматологія" })), { name: "", niche: "стоматологія" });
  assert.equal(parseHint("not-json"), null);
  assert.equal(parseHint(""), null);
  assert.equal(parseHint("x".repeat(700)), null);
  const evil = Buffer.from(JSON.stringify({ name: "Ann\u0000a\n--model x", niche: "<b>{x}</b>" })).toString("base64url");
  assert.deepEqual(parseHint(evil), { name: "Ann a --model x", niche: "b x /b" });
  assert.ok(!/[\u0000-\u001f]/.test(buildPrompt(parseHint(evil) ?? {}, "uk")), "no control characters reach whisper");
});
