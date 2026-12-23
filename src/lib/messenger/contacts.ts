// Приведення контактів до одного вигляду — за ними розмова знаходить свій лід
export function normPhone(v?: string | null) {
  const d = (v ?? '').replace(/\D/g, '')
  return d.length >= 7 ? d : ''
}

export function normTelegram(v?: string | null) {
  const t = (v ?? '').trim().replace(/^https?:\/\//i, '').replace(/^t\.me\//i, '').replace(/^@/, '').toLowerCase()
  // Нік Telegram: латиниця, цифри й підкреслення, від 4 знаків. Прочерк, «немає», номер чи довільний текст ніком не вважаємо
  const u = t.split(/[/?\s]/)[0]
  return /^[a-z][a-z0-9_]{3,31}$/.test(u) ? u : ''
}

export { normInstagram } from './ig'
