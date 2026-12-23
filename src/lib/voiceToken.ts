// The upload token (server only): the CRM signs «callId.expires» with VOICE_WORKER_SECRET; the Mac worker checks it the same way.
import { createHmac, timingSafeEqual } from "node:crypto";

const sign = (secret: string, body: string) => createHmac("sha256", secret).update(`voice-upload:${body}`).digest("base64url");
export function uploadToken(secret: string, callId: string, now = Date.now(), ttlMs = 3 * 3600_000): string {
  const body = `${callId}.${Math.floor((now + ttlMs) / 1000)}`;
  return `${body}.${sign(secret, body)}`;
}
/** → the callId, or null (bad signature / expired / another call) */
export function checkUploadToken(secret: string, token: string, now = Date.now()): string | null {
  const [id, exp, sig] = token.split(".");
  if (!id || !exp || !sig || !secret) return null;
  const want = Buffer.from(sign(secret, `${id}.${exp}`)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  if (Number(exp) * 1000 < now) return null;
  return id;
}

