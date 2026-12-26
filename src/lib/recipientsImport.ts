// Campaign → «Імпорт» of recipients from an .xlsx / .xls / .csv the owner uploads (parsed in the browser with SheetJS).
// Columns by name (Instagram username / username / Instagram / нікнейм; Message text / message / Текст повідомлення / повідомлення),
// otherwise the first two columns. Rows without a username or a message are skipped.
import * as XLSX from "xlsx";

export type ImportedRecipient = { instagramUsername: string; messageText: string };

export function parseRecipientsWorkbook(data: string | ArrayBuffer, type: "binary" | "array" = "binary"): ImportedRecipient[] {
  const wb = XLSX.read(data, { type });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return [];
  const rows = XLSX.utils.sheet_to_json<Record<string, string>>(ws);
  return rows
    .map((row) => {
      const username = (row["Instagram username"] || row["username"] || row["Instagram"] || row["нікнейм"] || Object.values(row)[0])?.toString().trim();
      const message = (row["Message text"] || row["message"] || row["Текст повідомлення"] || row["повідомлення"] || Object.values(row)[1])?.toString().trim();
      return { instagramUsername: username, messageText: message };
    })
    .filter((r): r is ImportedRecipient => !!r.instagramUsername && !!r.messageText);
}
