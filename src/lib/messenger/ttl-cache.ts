// Простий кеш у пам'яті екземпляра сервера: довідники та права не читаються з бази на кожен запит.
// Зміни в іншому екземплярі видно щонайпізніше через TTL.
const store = new Map<string, { exp: number; value: Promise<unknown> }>()

export function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = store.get(key)
  if (hit && hit.exp > Date.now()) return hit.value as Promise<T>
  const value = load().catch(e => { store.delete(key); throw e })
  store.set(key, { exp: Date.now() + ttlMs, value })
  return value
}

// Скинути кеш за префіксом (після змін у налаштуваннях)
export function invalidate(prefix: string) {
  for (const k of store.keys()) if (k.startsWith(prefix)) store.delete(k)
}
