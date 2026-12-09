// Minimal Google Sheets client (service account from gscApi.ts, scope spreadsheets).
// Table: ADS_SHEET_ID — the service account is an Editor there. Never logs the key or the token.
import { googleAccessToken, GscApiError } from "@/lib/gscApi";

export const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const API = "https://sheets.googleapis.com/v4/spreadsheets";

export const adsSheetId = () => process.env.ADS_SHEET_ID?.trim() || null;

export class SheetsError extends GscApiError {}

async function call<T>(url: string, init: RequestInit = {}, retries = 2): Promise<T> {
  const token = await googleAccessToken(SHEETS_SCOPE);
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000), headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}`, "content-type": "application/json" } });
  if ((res.status === 429 || res.status >= 500) && retries > 0) {
    await new Promise((r) => setTimeout(r, 1500 * (3 - retries)));
    return call<T>(url, init, retries - 1);
  }
  const j = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & T;
  if (!res.ok) throw new SheetsError(j.error?.message ?? `Google Sheets: HTTP ${res.status}`, res.status);
  return j;
}

/** 'FB → CRM'!A1:M — a sheet title quoted for A1 notation */
export const a1 = (title: string, range = "") => `'${title.replace(/'/g, "''")}'${range ? `!${range}` : ""}`;

export async function sheetTitles(spreadsheetId: string): Promise<string[]> {
  const j = await call<{ sheets?: { properties: { title: string } }[] }>(`${API}/${spreadsheetId}?fields=sheets.properties.title`);
  return (j.sheets ?? []).map((s) => s.properties.title);
}

export async function sheetProps(spreadsheetId: string): Promise<{ sheetId: number; title: string }[]> {
  const j = await call<{ sheets?: { properties: { sheetId: number; title: string } }[] }>(`${API}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`);
  return (j.sheets ?? []).map((s) => s.properties);
}

/** Renames a sheet, freezes and bolds its first row and writes the header into it. */
export async function renameSheetWithHeader(spreadsheetId: string, sheetId: number, title: string, header: readonly string[]): Promise<void> {
  await call(`${API}/${spreadsheetId}:batchUpdate`, {
    method: "POST",
    body: JSON.stringify({ requests: [
      { updateSheetProperties: { properties: { sheetId, title, gridProperties: { frozenRowCount: 1 } }, fields: "title,gridProperties.frozenRowCount" } },
      { repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: "userEnteredFormat.textFormat.bold" } },
    ] }),
  });
  await writeValues(spreadsheetId, a1(title, "A1"), [header as string[]]);
}

/** Creates the sheet with a bold frozen header row if it doesn't exist; an existing sheet is left as is. */
export async function ensureSheet(spreadsheetId: string, title: string, header: readonly string[]): Promise<{ created: boolean }> {
  if ((await sheetTitles(spreadsheetId)).includes(title)) return { created: false };
  const add = await call<{ replies: { addSheet: { properties: { sheetId: number } } }[] }>(`${API}/${spreadsheetId}:batchUpdate`, {
    method: "POST",
    body: JSON.stringify({ requests: [{ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } }] }),
  });
  const sheetId = add.replies[0].addSheet.properties.sheetId;
  await writeValues(spreadsheetId, a1(title, "A1"), [header as string[]]);
  await call(`${API}/${spreadsheetId}:batchUpdate`, {
    method: "POST",
    body: JSON.stringify({ requests: [{ repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: "userEnteredFormat.textFormat.bold" } }] }),
  });
  return { created: true };
}

/** Raw cell values (numbers stay numbers, dates typed as dates come as serial numbers). */
export async function readValues(spreadsheetId: string, range: string): Promise<unknown[][]> {
  const j = await call<{ values?: unknown[][] }>(`${API}/${spreadsheetId}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
  return j.values ?? [];
}

export async function writeValues(spreadsheetId: string, range: string, values: unknown[][]): Promise<void> {
  await call(`${API}/${spreadsheetId}/values/${encodeURIComponent(range)}?valueInputOption=RAW`, { method: "PUT", body: JSON.stringify({ values }) });
}

export async function appendValues(spreadsheetId: string, range: string, values: unknown[][]): Promise<void> {
  await call(`${API}/${spreadsheetId}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { method: "POST", body: JSON.stringify({ values }) });
}

export async function clearValues(spreadsheetId: string, range: string): Promise<void> {
  await call(`${API}/${spreadsheetId}/values/${encodeURIComponent(range)}:clear`, { method: "POST", body: "{}" });
}
