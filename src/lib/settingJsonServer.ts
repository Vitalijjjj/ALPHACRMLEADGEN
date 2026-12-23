import type { Prisma } from "@prisma/client";
import { db, ensureSchema } from "@/lib/db";

// A small JSON setting (one Setting row): read with a normalizer (missing / broken → defaults), write as is.
export async function readSetting<T>(key: string, normalize: (raw: unknown) => T): Promise<T> {
  await ensureSchema();
  const row = await db.setting.findUnique({ where: { key } });
  return normalize(row?.value ?? null);
}
export async function writeSetting<T>(key: string, value: T): Promise<T> {
  await ensureSchema();
  const v = value as unknown as Prisma.InputJsonValue;
  await db.setting.upsert({ where: { key }, create: { key, value: v }, update: { value: v } });
  return value;
}
