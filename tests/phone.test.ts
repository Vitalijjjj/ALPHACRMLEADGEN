// Телефони → E.164: Україна, Польща, Німеччина, США; пробіли, дужки, ведучий 0, 380 без «+», кілька номерів, маскування.
import { test } from "node:test";
import assert from "node:assert/strict";
import { maskE164, normalizePhoneField, toE164 } from "@/lib/phone";

test("Україна: усі звичні форми → +380…", () => {
  for (const v of ["+38 (067) 123-45-67", "+380671234567", "380671234567", "380 67 123 45 67", "067 123 45 67", "(067)1234567", "0671234567", "80671234567", "671234567", "00380671234567", " +38-067-123-45-67 "])
    assert.equal(toE164(v), "+380671234567", v);
});

test("Польща, Німеччина, США", () => {
  assert.equal(toE164("+48 512 345 678"), "+48512345678");
  assert.equal(toE164("48512345678"), "+48512345678");
  assert.equal(toE164("0048 512-345-678"), "+48512345678");
  assert.equal(toE164("+49 (0) 151 2345 6789"), "+4915123456789", "trunk (0) after the code is dropped");
  assert.equal(toE164("0049 151 23456789"), "+4915123456789");
  assert.equal(toE164("4915123456789"), "+4915123456789");
  assert.equal(toE164("+1 (212) 555-0123"), "+12125550123");
  assert.equal(toE164("1 212 555 0123"), "+12125550123");
  assert.equal(toE164("(212) 555-0123"), "+12125550123");
});

test("невідома країна / сміття → null (поле зберігає цифри як були)", () => {
  assert.equal(toE164("0151 2345678"), null, "German local: country unknown");
  assert.equal(toE164("12345"), null);
  assert.equal(toE164("+0671234567"), null, "«+0…» is not a country code");
  assert.equal(toE164(""), null);
  assert.equal(toE164(null), null);
  assert.equal(normalizePhoneField("0151 2345678"), "01512345678");
  assert.equal(normalizePhoneField("немає"), "");
  assert.equal(normalizePhoneField(null), "");
});

test("поле з кількома номерами: кожен окремо, без повторів", () => {
  assert.equal(normalizePhoneField("067 123 45 67, +48 512 345 678"), "+380671234567, +48512345678");
  assert.equal(normalizePhoneField("0671234567; +380671234567"), "+380671234567");
  assert.equal(normalizePhoneField("+38 (067) 123-45-67"), "+380671234567");
  assert.equal(normalizePhoneField("+380671234567"), "+380671234567", "idempotent");
  assert.equal(normalizePhoneField(normalizePhoneField("0671234567, 0151 2345678")), "+380671234567, 01512345678");
});

test("маска для звітів: без середини номера", () => {
  assert.equal(maskE164("+380671234567"), "+38067•••••67");
  assert.equal(maskE164("+48512345678"), "+48512••••78");
  assert.equal(maskE164("123"), "•••");
});
