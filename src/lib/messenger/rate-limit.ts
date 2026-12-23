import { db } from '@/lib/db'

// Обмеження частоти на базі даних: працює однаково на всіх серверних екземплярах.
/** true — ліміт вичерпано. Інакше спробу зараховано. */
export async function limited(key: string, max: number, windowMs: number): Promise<boolean> {
  const k = key.slice(0, 190)
  if ((await db.chatRateHit.count({ where: { key: k, createdAt: { gte: new Date(Date.now() - windowMs) } } })) >= max) return true
  await db.chatRateHit.create({ data: { key: k } }).catch(() => null)
  return false
}
