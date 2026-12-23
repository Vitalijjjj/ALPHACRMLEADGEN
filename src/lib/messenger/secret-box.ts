import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'

// Шифрування чутливих налаштувань у базі (ключі Telegram). Ключ — CHAT_SECRET_KEY (НЕ AUTH_SECRET: той належить NextAuth
// і не має змінюватись). Витік або копія бази самі по собі ці значення не розкривають.
const PREFIX = 'enc:v1:'

function key(): Buffer | null {
  const secret = process.env.CHAT_SECRET_KEY
  return secret && secret.length >= 16 ? createHash('sha256').update(`messenger-secret-box|${secret}`).digest() : null
}
export const secretBoxReady = () => !!key()

/** Без CHAT_SECRET_KEY нічого не зберігаємо відкритим текстом — кидаємо помилку. */
export function seal(plain: string): string {
  const k = key()
  if (!k) throw new Error('CHAT_SECRET_KEY не задано')
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', k, iv)
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')
}

/** null, якщо розшифрувати не вдалося (ключ змінили — значення треба ввести знову) або значення не зашифроване. */
export function open(stored: string | null | undefined): string | null {
  if (!stored || !stored.startsWith(PREFIX)) return null
  const k = key()
  if (!k) return null
  try {
    const raw = Buffer.from(stored.slice(PREFIX.length), 'base64')
    const d = createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12))
    d.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8')
  } catch { return null }
}
