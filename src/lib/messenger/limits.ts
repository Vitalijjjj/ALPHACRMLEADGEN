// Обмеження на файли в переписці. Без серверних залежностей — підключається і в браузері.
// Файли — лише до 4 МБ і лише в базі (Vercel Blob не використовуємо).
export const SMALL_FILE_BYTES = 4 * 1024 * 1024
export function sizeLabel(n: number) {
  return n >= 1073741824 ? `${(n / 1073741824).toFixed(2)} ГБ` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`
}
