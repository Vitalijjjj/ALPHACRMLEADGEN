// Where КП files go: kp/<slug>/{index.php, page.php, meta.php} on the site's hosting.
//   index.php — `define('KP_SLUG', …); require ../gate.php` (the site's kp/gate.php checks expiry → 410, PIN, sends noindex headers);
//   page.php / meta.php — the page and its rules; requested directly they answer 404 (the first line exits), gate.php reads them
//   as text. So /kp/<slug>/ works WITHOUT any .htaccess change; directory listing is impossible (every folder has index.php).
// Publishers: KP_LOCAL_DIR (a local folder imitating public_html — dev / tests) or FTPS (KP_FTP_* in Vercel env, a separate
// Hostinger FTP account limited to public_html/kp, explicit TLS). Nothing is uploaded while KP_PUBLISH_ENABLED is off (kpServer checks it first).
import { mkdir, rm, writeFile, rename } from "node:fs/promises";
import { join, posix, resolve } from "node:path";
import { Readable } from "node:stream";
import { isIP } from "node:net";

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

/**
 * FTPS settings (owner's decision 26.12.2026: a separate Hostinger FTP account limited to public_html/kp, explicit TLS; no SFTP —
 * that would need the main SSH user with access to the whole hosting). Names only in docs; values live in Vercel env.
 */
export type FtpsEnv = { host: string; port: number; user: string; password: string; root: string; servername?: string; ca?: string };
export function ftpsEnv(env: Record<string, string | undefined> = process.env): FtpsEnv | null {
  const host = (env.KP_FTP_HOST ?? "").trim(), user = (env.KP_FTP_USER ?? "").trim(), password = env.KP_FTP_PASSWORD ?? "";
  if (!host || !user || !password) return null;
  const caRaw = (env.KP_FTP_CA ?? "").trim();
  // KP_FTP_CA — only for a self-signed server certificate (PEM, or base64 of it as one line); Hostinger's is checked against system CAs
  const ca = caRaw ? (caRaw.includes("BEGIN") ? caRaw.replace(/\\n/g, "\n") : Buffer.from(caRaw, "base64").toString("utf8")) : undefined;
  return { host, port: Number(env.KP_FTP_PORT) || 21, user, password, root: (env.KP_FTP_ROOT ?? "/").trim().replace(/\/+$/, "") || "/", servername: (env.KP_FTP_SERVERNAME ?? "").trim() || undefined, ca };
}

type FtpClient = {
  access(o: Record<string, unknown>): Promise<unknown>; close(): void; ensureDir(p: string): Promise<void>; cd(p: string): Promise<unknown>;
  uploadFrom(src: NodeJS.ReadableStream, dst: string): Promise<unknown>; rename(a: string, b: string): Promise<unknown>;
  remove(p: string, ignoreErrors?: boolean): Promise<unknown>; removeDir(p: string): Promise<void>;
};
/**
 * FTPS (explicit TLS, AUTH TLS on port 21) to the hosting. The certificate is ALWAYS verified (system CAs, or KP_FTP_CA for a
 * self-signed one; host name = KP_FTP_SERVERNAME or the host) — the login is never sent over an unverified connection; data
 * connections are TLS too. Files go to <root>/<slug>/ via a temp name + rename (the page appears only when complete).
 */
export function ftpsPublisher(cfg: FtpsEnv, make?: () => Promise<FtpClient>): KpPublisher {
  const connect = async () => {
    const c = make ? await make() : (new (await import("basic-ftp")).Client(20_000) as unknown as FtpClient);
    await c.access({ host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, secure: true,
      secureOptions: { rejectUnauthorized: true, servername: cfg.servername ?? (isIP(cfg.host) ? undefined : cfg.host), ca: cfg.ca, minVersion: "TLSv1.2" } });
    return c;
  };
  const dir = (slug: string) => { if (!SAFE.test(slug)) throw new Error("bad slug"); return posix.join(cfg.root, slug); };
  return {
    async put(slug, files) {
      const c = await connect();
      try {
        const d = dir(slug);
        await c.ensureDir(d); // creates and enters the folder
        for (const name of order(files)) {
          const tmp = `.${name}.tmp`;
          await c.uploadFrom(Readable.from([Buffer.from(files[name], "utf8")]), tmp);
          await c.remove(name, true);
          await c.rename(tmp, name);
        }
      } finally { c.close(); }
    },
    async remove(slug) {
      const c = await connect();
      try { await c.removeDir(dir(slug)).catch((e: { code?: number }) => { if (e?.code !== 550) throw e; }); } finally { c.close(); }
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
  const ftps = ftpsEnv();
  if (ftps) return ftpsPublisher(ftps);
  return {
    put: async () => { throw new Error("Хостинг для КП не налаштовано (KP_FTP_HOST / KP_FTP_USER / KP_FTP_PASSWORD у Vercel env)"); },
    remove: async () => { throw new Error("Хостинг для КП не налаштовано"); },
  };
}
