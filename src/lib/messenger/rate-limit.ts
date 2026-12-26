import { db } from '@/lib/db'
import { ensureChatSchema } from './schema'

// Обмеження частоти на базі даних: працює однаково на всіх серверних екземплярах.
/** true — ліміт вичерпано. Інакше спробу зараховано. Збій бази не блокує роботу (ліміт — запобіжник, а не замок). */
export async function limited(key: string, max: number, windowMs: number): Promise<boolean> {
  const k = key.slice(0, 190)
  try {
    await ensureChatSchema()
    if ((await db.chatRateHit.count({ where: { key: k, createdAt: { gte: new Date(Date.now() - windowMs) } } })) >= max) return true
    await db.chatRateHit.create({ data: { key: k } }).catch(() => null)
  } catch { return false }
  return false
}
