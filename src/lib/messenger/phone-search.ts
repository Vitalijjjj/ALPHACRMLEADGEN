import { db } from '@/lib/db'

// Телефони зберігаються в довільному форматі — шукаємо за цифрами, прибравши все зайве на боці бази. Таблиця — наш "Lead".
export async function leadIdsByPhone(digits: string, mode: 'contains' | 'endsWith' = 'contains', take = 50) {
  if (!/^\d{4,}$/.test(digits)) return []
  const pattern = mode === 'contains' ? `%${digits}%` : `%${digits}`
  const rows = await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Lead" WHERE "phone" IS NOT NULL AND regexp_replace("phone", '\\D', '', 'g') LIKE ${pattern} LIMIT ${Number(take)}`
  return rows.map(r => r.id)
}
