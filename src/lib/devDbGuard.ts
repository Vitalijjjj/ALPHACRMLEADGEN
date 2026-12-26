// Guard for local development: outside production, the lazy tables of chat / КП / voice are created only in a LOCAL database
// (localhost, 127.0.0.1, ::1, host.docker.internal or a docker service name without dots). Otherwise a dev server started with
// the wrong .env would silently create new tables in a shared / production database.
export const TEST_ENV_ERROR = "Тестове середовище не налаштоване: DATABASE_URL дивиться не на локальну базу — нові таблиці чату, КП і голосу не створюються. Запускай через scripts/dev-voice-kp.sh.";

export class TestEnvError extends Error {
  constructor() { super(TEST_ENV_ERROR); this.name = "TestEnvError"; }
}

export function isLocalDbUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  let host: string;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  host = host.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "::1" || host === "host.docker.internal" || /^127\./.test(host)) return true;
  return /^[a-z0-9_-]+$/.test(host) && !/^\d+$/.test(host); // docker compose service name (postgres, db …)
}

/** true — new tables may be created here (production, or a local database). */
export function newTablesAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV === "production" || isLocalDbUrl(env.DATABASE_URL);
}
