// The upload token from the CRM (src/lib/voiceToken.ts): «callId.expires.signature», HMAC-SHA256 with VOICE_WORKER_SECRET.
import { createHmac, timingSafeEqual } from "node:crypto";

const sign = (secret, body) => createHmac("sha256", secret).update(`voice-upload:${body}`).digest("base64url");
/** → the callId or null */
export function checkUploadToken(secret, token, now = Date.now()) {
  const [id, exp, sig] = String(token ?? "").split(".");
  if (!id || !exp || !sig || !secret || !/^call_[a-f0-9]{24}$/.test(id)) return null;
  const want = Buffer.from(sign(secret, `${id}.${exp}`)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  if (Number(exp) * 1000 < now) return null;
  return id;
}
