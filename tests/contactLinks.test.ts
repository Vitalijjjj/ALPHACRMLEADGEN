import { test } from "node:test";
import assert from "node:assert/strict";
import { contactHref, fillTemplate, firstName, hasKpLink, normalizeContactTemplates, templatesFor, tgUsername, DEFAULT_CONTACT_TEMPLATES } from "@/lib/contactLinks";
import { ACTION_KINDS } from "@/lib/leadActions";
import { CONTACT_ACTION } from "@/lib/contactLinks";

test("contact links: telegram by username / by number, whatsapp with text, viber, tel; hidden without data", () => {
  const lead = { phone: "+38 (099) 123-45-67", telegram: "@olena_shop" };
  assert.equal(contactHref("telegram", lead), "https://t.me/olena_shop");
  assert.equal(contactHref("telegram", lead, "Привіт"), `https://t.me/olena_shop?text=${encodeURIComponent("Привіт")}`);
  assert.equal(contactHref("telegram", { phone: "380991234567" }), "https://t.me/+380991234567");
  assert.equal(contactHref("whatsapp", lead, "Вітаю, Олено!"), `https://wa.me/380991234567?text=${encodeURIComponent("Вітаю, Олено!")}`);
  assert.equal(contactHref("viber", lead), "viber://chat?number=%2B380991234567");
  assert.equal(contactHref("call", lead), "tel:+380991234567");
  for (const ch of ["telegram", "whatsapp", "viber", "call"] as const) assert.equal(contactHref(ch, { phone: null, telegram: null }), null, ch);
  assert.equal(contactHref("telegram", { telegram: "https://t.me/olena_shop" }), "https://t.me/olena_shop");
  assert.equal(tgUsername("ab"), "");
});

test("templates: {ім'я} filled with the first name; a placeholder name is dropped cleanly", () => {
  assert.equal(fillTemplate("Вітаю, {ім'я}! Як справи?", { name: "Олена Петренко" }), "Вітаю, Олена! Як справи?");
  assert.equal(fillTemplate("Вітаю, {name}! Як справи?", { name: "Угода #12" }), "Вітаю! Як справи?");
  assert.equal(fillTemplate("{ім'я}, добрий день!", { name: "" }), "добрий день!");
  assert.equal(firstName("#12"), "");
});

test("templates: normalize keeps valid ones, defaults on garbage, filters by channel", () => {
  assert.deepEqual(normalizeContactTemplates(null), DEFAULT_CONTACT_TEMPLATES);
  const t = normalizeContactTemplates({ v: 2, items: [{ id: "a", name: "A", text: "x", channels: ["whatsapp", "sms"] }, { id: "a", text: "dup" }, { id: "b", text: "  " }, { id: "c", text: "y" }] });
  assert.deepEqual(t.items.map((x) => x.id), ["a", "c"]);
  assert.deepEqual(t.items[0].channels, ["whatsapp"]);
  assert.deepEqual(templatesFor(t, "telegram").map((x) => x.id), ["c"]);
});

test("every contact click kind is a LeadAction kind", () => {
  for (const a of Object.values(CONTACT_ACTION)) assert.ok((ACTION_KINDS as readonly string[]).includes(a.kind), a.kind);
  assert.equal(CONTACT_ACTION.whatsapp.label, "Написав у WhatsApp");
});

test("templates v2: 5 sales templates in uk and pl; a list saved before v2 gets them appended once; the owner's edits stay", () => {
  const ids = DEFAULT_CONTACT_TEMPLATES.items.map((t) => t.id);
  for (const id of ["hello", "meeting", "kp_send", "kp_check", "pay50"]) { assert.ok(ids.includes(id), id); assert.ok(ids.includes(`${id}_pl`), `${id}_pl`); }
  const old = normalizeContactTemplates({ items: [{ id: "hello", name: "Моє", text: "Моє привітання, {ім'я}", channels: ["telegram"] }, { id: "own", name: "Свій", text: "x" }] });
  assert.equal(old.v, 2);
  assert.equal(old.items[0].text, "Моє привітання, {ім'я}", "the owner's own text of «hello» is kept");
  assert.equal(old.items[1].id, "own");
  assert.ok(old.items.some((t) => t.id === "kp_send_pl"), "new standard ones appended");
  assert.equal(old.items.filter((t) => t.id === "hello").length, 1, "no duplicate");
  // saved as v2 without some defaults (the owner deleted them) → they do not come back
  assert.deepEqual(normalizeContactTemplates({ v: 2, items: [{ id: "own", text: "x" }] }).items.map((t) => t.id), ["own"]);
  // the client's language first, order otherwise kept
  const pl = templatesFor(DEFAULT_CONTACT_TEMPLATES, "telegram", "pl").map((t) => t.id);
  assert.equal(pl[0], "hello_pl");
  assert.ok(pl.indexOf("pay50_pl") < pl.indexOf("hello"));
  assert.equal(templatesFor(DEFAULT_CONTACT_TEMPLATES, "telegram", "en")[0].id, "hello", "no templates in that language → the usual order");
});

test("templates: {посилання на КП} → the КП link; no КП → the placeholder stays visible", () => {
  const t = DEFAULT_CONTACT_TEMPLATES.items.find((x) => x.id === "kp_send")!;
  assert.ok(hasKpLink(t.text));
  assert.ok(!hasKpLink("Вітаю, {ім'я}"));
  const filled = fillTemplate(t.text, { name: "Олена Петренко", kpUrl: "https://www.alphadigitalua.com/kp/AbC" });
  assert.ok(filled.startsWith("Олена, як і домовлялися, надсилаю комерційну пропозицію: https://www.alphadigitalua.com/kp/AbC\n"));
  assert.ok(fillTemplate(t.text, { name: "Олена" }).includes("{посилання на КП}"));
  assert.ok(fillTemplate("КП: {kp}", { name: "", kpUrl: "https://x.test/kp/1" }).endsWith("https://x.test/kp/1"));
});

test("templates: polite — no pressure, no invented discounts, a question or an offer of help in every one", () => {
  for (const t of DEFAULT_CONTACT_TEMPLATES.items) {
    assert.ok(!/знижк|скидк|акці|терміново|лише сьогодні|останній шанс|rabat|zniżk|promocj|pilnie|tylko dziś/i.test(t.text), t.id);
    assert.ok(/\?|напишіть|підкажіть|пишіть|dać znać|pisać|Дякую|Dziękuję/i.test(t.text), `${t.id}: leaves the client room to answer`);
    assert.match(t.text, /\{ім'я\}/, `${t.id}: addresses the client by name`);
  }
});
