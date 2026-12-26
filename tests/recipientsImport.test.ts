// Campaign recipients import (SheetJS): a real .xlsx and a .csv built in memory, read the same way the page reads a FileReader
// binary string. Run before and after the xlsx upgrade (0.18.5 → 0.20.3 from cdn.sheetjs.com) — the result must be the same.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { parseRecipientsWorkbook } from "@/lib/recipientsImport";

const toBinary = (buf: Uint8Array) => Array.from(buf, (b) => String.fromCharCode(b)).join("");
function xlsxFile(rows: unknown[][]): string {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Лист1");
  return toBinary(new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer));
}

test("xlsx: named columns (uk / en), Cyrillic and emoji kept, empty rows skipped", () => {
  const got = parseRecipientsWorkbook(xlsxFile([
    ["Instagram username", "Message text"],
    ["olena_flowers", "Вітаю, Олено! Бачу, у вас чудові букети 💐"],
    ["", "без ніка — пропуск"],
    ["  dental.plus  ", "Добрий день!"],
    ["no_message", ""],
  ]));
  assert.deepEqual(got, [
    { instagramUsername: "olena_flowers", messageText: "Вітаю, Олено! Бачу, у вас чудові букети 💐" },
    { instagramUsername: "dental.plus", messageText: "Добрий день!" },
  ]);
  assert.deepEqual(parseRecipientsWorkbook(xlsxFile([["нікнейм", "Текст повідомлення"], ["a_b", "Привіт"]])), [{ instagramUsername: "a_b", messageText: "Привіт" }]);
});

test("xlsx: unknown headers → the first two columns; numbers become text", () => {
  assert.deepEqual(parseRecipientsWorkbook(xlsxFile([["Акаунт", "Що написати"], ["user1", "Текст 1"], [12345, 678]])), [
    { instagramUsername: "user1", messageText: "Текст 1" },
    { instagramUsername: "12345", messageText: "678" },
  ]);
});

test("csv (UTF-8 with a BOM, as Excel / Google Sheets export it)", () => {
  const csv = "\ufeffusername,message\nolena_flowers,\"Вітаю, Олено!\"\nivan,Привіт\n";
  const bin = toBinary(new TextEncoder().encode(csv));
  assert.deepEqual(parseRecipientsWorkbook(bin), [
    { instagramUsername: "olena_flowers", messageText: "Вітаю, Олено!" },
    { instagramUsername: "ivan", messageText: "Привіт" },
  ]);
});

test("an empty / broken file → nothing, no crash", () => {
  assert.deepEqual(parseRecipientsWorkbook(xlsxFile([])), []);
  assert.throws(() => parseRecipientsWorkbook(toBinary(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]))));
});
