// «Можливі дублі» — чисті правила: ключі, групи (зв'язність), «Це різні люди», доповнення полів, вибір основного.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dupKeys, findGroups, groupKey, isDismissed, mergedFields, suggestMain, type MergeLead } from "@/lib/possibleDuplicates";

test("ключі: різні записи одного номера → один ключ; кілька номерів; Telegram без @ і t.me; сміття не ключ", () => {
  assert.deepEqual(dupKeys({ phone: "050 111 22 33", telegram: null }), ["p:+380501112233"]);
  assert.deepEqual(dupKeys({ phone: "+380501112233", telegram: null }), dupKeys({ phone: "0501112233", telegram: null }));
  assert.deepEqual(dupKeys({ phone: "+380501112233, +48 512 345 678", telegram: "https://t.me/Olena_K" }), ["p:+380501112233", "p:+48512345678", "t:olena_k"]);
  assert.deepEqual(dupKeys({ phone: "123", telegram: "-" }), []);
  assert.deepEqual(dupKeys({ phone: null, telegram: "@olena_k" }), dupKeys({ phone: null, telegram: "t.me/OLENA_K" }));
});

test("групи: однаковий номер, однаковий нік, ланцюжок A–B–C; одиночки не група", () => {
  const g = findGroups([
    { id: "a", phone: "0501112233", telegram: null },
    { id: "b", phone: "+380 50 111 22 33", telegram: "olena_k" },
    { id: "c", phone: null, telegram: "@Olena_K" },
    { id: "d", phone: "0670000000", telegram: null },
    { id: "e", phone: "+48512345678", telegram: null },
    { id: "f", phone: "48 512 345 678", telegram: null },
  ]);
  assert.equal(g.length, 2);
  const abc = g.find((x) => x.ids.includes("a"))!;
  assert.deepEqual(abc.ids, ["a", "b", "c"]);
  assert.deepEqual(abc.by, ["phone", "telegram"]);
  assert.equal(abc.key, groupKey(["c", "b", "a"]));
  assert.deepEqual(g.find((x) => x.ids.includes("e"))!.ids, ["e", "f"]);
});

test("«Це різні люди»: група прихована, поки в неї не прийде новий лід", () => {
  assert.equal(isDismissed(["a", "b"], [["b", "a"]]), true);
  assert.equal(isDismissed(["a", "b"], [["a", "b", "c"]]), true, "частина відхиленої групи (один лід злили) — теж прихована");
  assert.equal(isDismissed(["a", "b", "x"], [["a", "b"]]), false, "новий лід з тим самим номером → знову показати");
});

const L = (o: Partial<MergeLead> & { id: string }): MergeLead => ({ number: 1, name: "Лід", phone: null, email: null, telegram: null, instagram: null, comment: null, tags: [], usedServices: [], links: [], customFields: {}, createdAt: "2026-01-01", ...o });

test("доповнення: основний нічого свого не втрачає; порожнє — з інших; телефони без повторів; теги, нотатки, поля воронки", () => {
  const main = L({ id: "m", number: 10, phone: "+380501112233", email: "a@x.ua", niche: null, tags: ["vip"], links: ["o1", "z"], customFields: { f1: "так", f2: "" }, comment: "основна" });
  const o1 = L({ id: "o1", number: 11, phone: "050 111 22 33, +48512345678", email: "b@x.ua", telegram: "@olena_k", niche: "квіти", tags: ["vip", "pl"], links: ["m", "y"], customFields: { f1: "ні", f2: "2", f3: "3" }, comment: "друга" });
  const { data, changes } = mergedFields(main, [o1]);
  assert.equal(data.email, undefined, "email основного лишається");
  assert.equal(data.telegram, "@olena_k");
  assert.equal(data.niche, "квіти");
  assert.equal(data.phone, "+380501112233, +48512345678");
  assert.deepEqual(data.tags, ["vip", "pl"]);
  assert.deepEqual(data.links, ["z", "y"], "без зв'язку на себе і на злитий лід");
  assert.equal(data.comment, "основна\n\nЗ ліда #11: друга");
  assert.deepEqual(data.customFields, { f1: "так", f2: "2", f3: "3" });
  assert.ok(changes.some((c) => c.label === "telegram" && c.from === "—"));
  assert.deepEqual(mergedFields(L({ id: "m", phone: "+380501112233" }), [L({ id: "o", phone: "0501112233" })]).data, {}, "той самий номер іншим записом — нічого не міняти");
});

test("основний за замовчуванням: з оплатами → з більшою історією → найстаріший", () => {
  assert.equal(suggestMain([{ id: "a", payments: 0, messages: 50, calls: 0, createdAt: "2026-01-01" }, { id: "b", payments: 1, messages: 0, calls: 0, createdAt: "2026-02-01" }]), "b");
  assert.equal(suggestMain([{ id: "a", payments: 0, messages: 1, calls: 0, createdAt: "2026-01-01" }, { id: "b", payments: 0, messages: 0, calls: 2, createdAt: "2026-02-01" }]), "b");
  assert.equal(suggestMain([{ id: "a", payments: 0, messages: 0, calls: 0, createdAt: "2026-02-01" }, { id: "b", payments: 0, messages: 0, calls: 0, createdAt: "2026-01-01" }]), "b");
});
