// Нік Instagram без @, посилання і зайвого (без доступу до бази — підключається і в браузері)
export function normInstagram(v?: string | null) {
  const t = (v ?? '').trim().replace(/^https?:\/\//i, '').replace(/^(www\.)?(instagram\.com|instagr\.am|ig\.me\/m)\//i, '').replace(/^@/, '').split(/[/?#\s]/)[0].toLowerCase()
  return /^[a-z0-9._]{1,30}$/.test(t) ? t : ''
}
