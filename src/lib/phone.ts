// Phones in E.164 («+380671234567»): one form for new and changed leads, so duplicates, messengers (WhatsApp = phone) and
// exports find the same person. Nothing is ever lost: a number we cannot place keeps its digits (and «+» if it had one).
//
//   «+38 (067) 123-45-67», «067 123 45 67», «380671234567», «0038067…», «8067…», «67 123 45 67» → +380671234567 (Ukraine by default)
//   «+48 512 345 678», «48512345678», «0048…»                                                       → +48512345678
//   «+49 (0) 151 2345 6789», «0049 151…»                                                            → +4915123456789
//   «+1 (212) 555-0123», «1 212 555 0123», «(212) 555-0123»                                         → +12125550123
//   «0151 2345678» (German local, 11+ digits from 0) — country unknown → «01512345678» as it was
// Several numbers in one field («…, …») are normalised one by one and joined with «, ».

const KNOWN: { cc: string; len: number[] }[] = [
  { cc: "380", len: [12] }, // UA: 380 + 9
  { cc: "48", len: [11] }, // PL: 48 + 9
  { cc: "49", len: [11, 12, 13] }, // DE: 49 + 9…11 (mobile 10–11)
  { cc: "1", len: [11] }, // US / CA: 1 + 10
];

/** one number → E.164 or null when the country cannot be told */
export function toE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let t = raw.trim();
  // «+49 (0) 151…» — the trunk 0 written in brackets after the country code is not dialled internationally
  t = t.replace(/^(\+|00)\s*(\d{1,3})\s*\(0\)/, "+$2");
  const intl = t.startsWith("+") || /^00[1-9]/.test(t);
  let d = t.replace(/\D/g, "");
  if (/^00[1-9]/.test(t)) d = d.slice(2);
  if (intl) return d.length >= 8 && d.length <= 15 && d[0] !== "0" ? `+${d}` : null;
  // written without «+»: a known country code with the right length
  for (const k of KNOWN) if (d.startsWith(k.cc) && k.len.includes(d.length)) return `+${d}`;
  // Ukrainian local forms
  if (d.length === 10 && d.startsWith("0")) return `+38${d}`;
  if (d.length === 11 && d.startsWith("80")) return `+3${d}`;
  if (d.length === 9 && /^[1-9]/.test(d)) return `+380${d}`;
  // North American 10 digits (area codes never start with 0 / 1)
  if (d.length === 10 && /^[2-9]/.test(d)) return `+1${d}`;
  return null;
}

/** digits and a leading «+» only (the old «cleanPhone») — for numbers we cannot place */
const clean = (v: string) => (v.trim().startsWith("+") ? "+" : "") + v.replace(/\D/g, "");

/** the «Телефон» field of a lead: every number in E.164 where possible, the rest cleaned; «» when there is no digit */
export function normalizePhoneField(raw: string | null | undefined): string {
  if (!raw) return "";
  const parts = raw.split(/[,;\n]|\s{2,}|\s\/\s/).map((s) => s.trim()).filter((s) => /\d/.test(s));
  const out: string[] = [];
  for (const p of parts) { const v = toE164(p) ?? clean(p); if (v && v !== "+" && !out.includes(v)) out.push(v); }
  return out.join(", ");
}

/** for logs and dry-run reports: «+380671234567» → «+38067•••••67» */
export function maskE164(v: string): string {
  const d = v.replace(/\D/g, "");
  if (d.length < 7) return "•".repeat(d.length);
  return `${v.startsWith("+") ? "+" : ""}${d.slice(0, 5)}${"•".repeat(d.length - 7)}${d.slice(-2)}`;
}
