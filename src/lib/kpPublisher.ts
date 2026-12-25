// Where КП files go: kp/<slug>/{index.php, page.php, meta.php} on the site's hosting.
//   index.php — `define('KP_SLUG', …); require ../gate.php` (the site's kp/gate.php checks expiry → 410, PIN, sends noindex headers);
//   page.php / meta.php — the page and its rules; requested directly they answer 404 (the first line exits), gate.php reads them
//   as text. So /kp/<slug>/ works WITHOUT any .htaccess change; directory listing is impossible (every folder has index.php).
// Publishers: KP_LOCAL_DIR (a local folder imitating public_html — dev / tests) or SFTP (KP_SFTP_* in Vercel env, a separate
// SFTP user limited to public_html/kp). Nothing is uploaded while KP_PUBLISH_ENABLED is off (kpServer checks it first).
import { mkdir, rm, writeFile, rename } from "node:fs/promises";
import { join, posix, resolve } from "node:path";
import { createHash } from "node:crypto";

export interface KpPublisher { put(slug: string, files: Record<string, string>): Promise<void>; remove(slug: string): Promise<void> }

const SAFE = /^[A-Za-z0-9]{32,64}$/;
export const KP_FILES = ["meta.php", "page.php", "index.php"] as const; // upload order: index.php last (the page appears only when complete)
const ALLOWED = new Set<string>(KP_FILES);
const GUARD = "<?php defined('KP_GATE') || (http_response_code(404) and exit); ?>\n";

/** the files of one КП on the hosting (the HTML never contains «<?»: client text is escaped, the scripts have none) */
export function kpSiteFiles(slug: string, html: string, meta: Record<string, unknown>): Record<(typeof KP_FILES)[number], string> {
  if (!SAFE.test(slug)) throw new Error("bad slug");
  return {
    "meta.php": GUARD + JSON.stringify(meta),
    "page.php": GUARD + html.replace(/<\?/g, "&lt;?"),
    "index.php": `<?php\n// КП-презентація: усе перевіряє kp/gate.php (строк дії, PIN, noindex)\ndefine('KP_SLUG', '${slug}');\nrequire dirname(__DIR__) . '/gate.php';\n`,
  };
}
/** the content of page.php / meta.php without the guard line */
export const unguard = (s: string) => (s.startsWith(GUARD) ? s.slice(GUARD.length) : s);

export function localPublisher(root: string): KpPublisher {
  const base = resolve(root, "kp");
  const dir = (slug: string) => { if (!SAFE.test(slug)) throw new Error("bad slug"); return join(base, slug); };
  return {
    async put(slug, files) {
      const d = dir(slug);
      await mkdir(d, { recursive: true, mode: 0o755 });
      for (const name of order(files)) {
        const tmp = join(d, `.${name}.tmp`);
        await writeFile(tmp, files[name], { mode: 0o644 });
        await rename(tmp, join(d, name));
      }
    },
    async remove(slug) { await rm(dir(slug), { recursive: true, force: true }); },
  };
}
function order(files: Record<string, string>): string[] {
  for (const n of Object.keys(files)) if (!ALLOWED.has(n)) throw new Error(`file ${n} not allowed`);
  return KP_FILES.filter((n) => n in files);
}

/** SFTP settings from the environment (names only in docs; values live in Vercel env) */
export type SftpEnv = { host: string; port: number; username: string; privateKey?: string; password?: string; root: string; hostKey?: string };
export function sftpEnv(env: NodeJS.ProcessEnv = process.env): SftpEnv | null {
  const host = (env.KP_SFTP_HOST ?? "").trim();
  const username = (env.KP_SFTP_USER ?? "").trim();
  if (!host || !username) return null;
  const keyRaw = (env.KP_SFTP_KEY ?? "").trim();
  // the key may be stored base64-encoded (one line in Vercel env) or as PEM with \n
  const privateKey = keyRaw ? (keyRaw.includes("BEGIN") ? keyRaw.replace(/\\n/g, "\n") : Buffer.from(keyRaw, "base64").toString("utf8")) : undefined;
  const password = env.KP_SFTP_PASSWORD || undefined;
  if (!privateKey && !password) return null;
  return { host, port: Number(env.KP_SFTP_PORT) || 22, username, privateKey, password, root: (env.KP_SFTP_ROOT ?? "kp").replace(/\/+$/, "") || "kp", hostKey: (env.KP_SFTP_HOSTKEY ?? "").trim() || undefined };
}

type SftpClient = {
  connect(o: Record<string, unknown>): Promise<unknown>; end(): Promise<unknown>; mkdir(p: string, rec?: boolean): Promise<unknown>;
  put(src: Buffer, dst: string, o?: Record<string, unknown>): Promise<unknown>; rename(a: string, b: string): Promise<unknown>; posixRename?(a: string, b: string): Promise<unknown>;
  delete(p: string, noErr?: boolean): Promise<unknown>; rmdir(p: string, rec?: boolean): Promise<unknown>; exists(p: string): Promise<false | string>;
};
/**
 * SFTP to the hosting. The host key is pinned (KP_SFTP_HOSTKEY = «SHA256:…» as `ssh-keyscan | ssh-keygen -lf -` prints it):
 * without a match the connection is refused — no silent man-in-the-middle. Files go to <root>/<slug>/ via a temp name + rename.
 */
export function sftpPublisher(cfg: SftpEnv, make?: () => Promise<SftpClient>): KpPublisher {
  const connect = async () => {
    if (!cfg.hostKey) throw new Error("KP_SFTP_HOSTKEY не задано — без відбитка ключа сервера публікація по SFTP вимкнена");
    const c = make ? await make() : (new ((await import("ssh2-sftp-client")).default)() as unknown as SftpClient);
    await c.connect({
      host: cfg.host, port: cfg.port, username: cfg.username, privateKey: cfg.privateKey, password: cfg.password, readyTimeout: 15_000, retries: 1,
      hostVerifier: (key: Buffer) => `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}` === cfg.hostKey,
    });
    return c;
  };
  const dir = (slug: string) => { if (!SAFE.test(slug)) throw new Error("bad slug"); return posix.join(cfg.root, slug); };
  return {
    async put(slug, files) {
      const c = await connect();
      try {
        const d = dir(slug);
        await c.mkdir(d, true);
        for (const name of order(files)) {
          const tmp = posix.join(d, `.${name}.tmp`), dst = posix.join(d, name);
          await c.put(Buffer.from(files[name], "utf8"), tmp, { mode: 0o644 });
          if (c.posixRename) await c.posixRename(tmp, dst); else { if (await c.exists(dst)) await c.delete(dst, true); await c.rename(tmp, dst); }
        }
      } finally { await c.end().catch(() => {}); }
    },
    async remove(slug) {
      const c = await connect();
      try { const d = dir(slug); if (await c.exists(d)) await c.rmdir(d, true); } finally { await c.end().catch(() => {}); }
    },
  };
}

let override: KpPublisher | null = null;
/** tests swap the publisher */
export function setKpPublisher(p: KpPublisher | null) { override = p; }
export function kpPublisher(): KpPublisher {
  if (override) return override;
  const local = process.env.KP_LOCAL_DIR;
  if (local) return localPublisher(local);
  const sftp = sftpEnv();
  if (sftp) return sftpPublisher(sftp);
  return {
    put: async () => { throw new Error("Хостинг для КП не налаштовано (KP_SFTP_HOST / KP_SFTP_USER / KP_SFTP_KEY у Vercel env)"); },
    remove: async () => { throw new Error("Хостинг для КП не налаштовано"); },
  };
}
