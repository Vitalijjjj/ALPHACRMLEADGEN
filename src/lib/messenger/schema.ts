// Таблиці месенджерів (messenger-kit) — ліниво, як ensureVoiceSchema: деплой міграцій не запускає.
// DDL збігається з prisma/schema.prisma (згенеровано prisma migrate diff), тож db push на тестовій базі не бачить різниці.
import { db } from "@/lib/db";
import { TestEnvError, newTablesAllowed } from "@/lib/devDbGuard";

export const CHAT_SQL: string[] = [
  `CREATE TABLE IF NOT EXISTS "ChatAccount" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "phone" TEXT,
    "status" TEXT NOT NULL DEFAULT 'new',
    "pairingData" TEXT,
    "pairingInput" TEXT,
    "pairingInputAt" TIMESTAMP(3),
    "error" TEXT,
    "userIds" TEXT NOT NULL DEFAULT '["owner"]',
    "wantLogout" BOOLEAN NOT NULL DEFAULT false,
    "createLeads" BOOLEAN NOT NULL DEFAULT false,
    "saveAll" BOOLEAN NOT NULL DEFAULT false,
    "saveGroups" BOOLEAN NOT NULL DEFAULT false,
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatAccount_pkey" PRIMARY KEY ("id")
)`,
  `CREATE TABLE IF NOT EXISTS "ChatMessage" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "peer" TEXT NOT NULL,
    "peerName" TEXT,
    "peerUsername" TEXT,
    "peerPhone" TEXT,
    "direction" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "externalId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'received',
    "error" TEXT,
    "dealId" TEXT,
    "contactId" TEXT,
    "authorId" TEXT,
    "readAt" TIMESTAMP(3),
    "sendAt" TIMESTAMP(3),
    "takenAt" TIMESTAMP(3),
    "fileId" TEXT,
    "fileName" TEXT,
    "fileMime" TEXT,
    "fileSize" INTEGER,
    "editText" TEXT,
    "editAskedAt" TIMESTAMP(3),
    "editedAt" TIMESTAMP(3),
    "mediaAskedAt" TIMESTAMP(3),
    "mediaError" TEXT,
    "mediaGoneAt" TIMESTAMP(3),
    "reaction" TEXT,
    "reactedAt" TIMESTAMP(3),
    "reactAskedAt" TIMESTAMP(3),
    "reactError" TEXT,
    "deleteAskedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,
    "replyToExt" TEXT,
    "isGroup" BOOLEAN NOT NULL DEFAULT false,
    "topicId" TEXT,
    "topicTitle" TEXT,
    "senderName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ChatMessage_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ChatAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE
)`,
  `CREATE TABLE IF NOT EXISTS "ChatFile" (
    "id" TEXT NOT NULL,
    "accountId" TEXT,
    "name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatFile_pkey" PRIMARY KEY ("id")
)`,
  `CREATE TABLE IF NOT EXISTS "ChatRead" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "peer" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatRead_pkey" PRIMARY KEY ("id")
)`,
  `CREATE TABLE IF NOT EXISTS "ChatAvatar" (
    "accountId" TEXT NOT NULL,
    "peer" TEXT NOT NULL,
    "mime" TEXT,
    "data" BYTEA,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatAvatar_pkey" PRIMARY KEY ("accountId","peer")
)`,
  `CREATE TABLE IF NOT EXISTS "ChatSetting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatSetting_pkey" PRIMARY KEY ("key")
)`,
  `CREATE TABLE IF NOT EXISTS "ChatRateHit" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatRateHit_pkey" PRIMARY KEY ("id")
)`,
  // «Зберігати всі особисті чати» (рішення власника 25.12.2026): додано до вже створених таблиць без міграції
  `ALTER TABLE "ChatAccount" ADD COLUMN IF NOT EXISTS "saveAll" BOOLEAN NOT NULL DEFAULT false`,
  // «Включно з групами і гілками» (рішення власника 25.12.2026): групи й теми супергруп — окремі розмови «Без ліда»
  `ALTER TABLE "ChatAccount" ADD COLUMN IF NOT EXISTS "saveGroups" BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE "ChatMessage" ADD COLUMN IF NOT EXISTS "isGroup" BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE "ChatMessage" ADD COLUMN IF NOT EXISTS "topicId" TEXT`,
  `ALTER TABLE "ChatMessage" ADD COLUMN IF NOT EXISTS "topicTitle" TEXT`,
  `ALTER TABLE "ChatMessage" ADD COLUMN IF NOT EXISTS "senderName" TEXT`,
  `CREATE INDEX IF NOT EXISTS "ChatMessage_dealId_createdAt_idx" ON "ChatMessage"("dealId", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "ChatMessage_externalId_idx" ON "ChatMessage"("externalId")`,
  `CREATE INDEX IF NOT EXISTS "ChatMessage_accountId_peer_createdAt_idx" ON "ChatMessage"("accountId", "peer", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "ChatMessage_status_idx" ON "ChatMessage"("status")`,
  `CREATE INDEX IF NOT EXISTS "ChatMessage_editAskedAt_idx" ON "ChatMessage"("editAskedAt")`,
  `CREATE INDEX IF NOT EXISTS "ChatMessage_mediaAskedAt_idx" ON "ChatMessage"("mediaAskedAt")`,
  `CREATE INDEX IF NOT EXISTS "ChatMessage_reactAskedAt_idx" ON "ChatMessage"("reactAskedAt")`,
  `CREATE INDEX IF NOT EXISTS "ChatMessage_deleteAskedAt_idx" ON "ChatMessage"("deleteAskedAt")`,
  `CREATE INDEX IF NOT EXISTS "ChatMessage_contactId_idx" ON "ChatMessage"("contactId")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "ChatMessage_accountId_externalId_key" ON "ChatMessage"("accountId", "externalId")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "ChatRead_userId_accountId_peer_key" ON "ChatRead"("userId", "accountId", "peer")`,
  `CREATE INDEX IF NOT EXISTS "ChatRateHit_key_createdAt_idx" ON "ChatRateHit"("key", "createdAt")`,
];

let ready: Promise<void> | null = null;
export function ensureChatSchema(): Promise<void> {
  if (!newTablesAllowed()) return Promise.reject(new TestEnvError());
  ready ??= (async () => {
    for (const s of CHAT_SQL) await db.$executeRawUnsafe(s);
  })().catch((e) => { ready = null; throw e; });
  return ready;
}
