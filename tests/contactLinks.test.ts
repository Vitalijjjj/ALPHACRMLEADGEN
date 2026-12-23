import { test } from "node:test";
import assert from "node:assert/strict";
import { contactHref, fillTemplate, firstName, normalizeContactTemplates, templatesFor, tgUsername, DEFAULT_CONTACT_TEMPLATES } from "@/lib/contactLinks";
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
  const t = normalizeContactTemplates({ items: [{ id: "a", name: "A", text: "x", channels: ["whatsapp", "sms"] }, { id: "a", text: "dup" }, { id: "b", text: "  " }, { id: "c", text: "y" }] });
  assert.deepEqual(t.items.map((x) => x.id), ["a", "c"]);
  assert.deepEqual(t.items[0].channels, ["whatsapp"]);
  assert.deepEqual(templatesFor(t, "telegram").map((x) => x.id), ["c"]);
});

test("every contact click kind is a LeadAction kind", () => {
  for (const a of Object.values(CONTACT_ACTION)) assert.ok((ACTION_KINDS as readonly string[]).includes(a.kind), a.kind);
  assert.equal(CONTACT_ACTION.whatsapp.label, "Написав у WhatsApp");
});
