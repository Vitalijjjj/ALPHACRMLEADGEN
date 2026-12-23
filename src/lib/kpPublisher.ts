// Where КП files go. Now: a LOCAL folder that imitates the hosting (KP_LOCAL_DIR = …/public_html). The real hosting
// (SFTP from this server, credentials in Vercel env — see docs/kp.md) is connected only after the owner's «так».
import { mkdir, rm, writeFile, rename } from "node:fs/promises";
import { join, resolve } from "node:path";

export interface KpPublisher { put(slug: string, files: Record<string, string>): Promise<void>; remove(slug: string): Promise<void> }

const SAFE = /^[A-Za-z0-9]{32,64}$/;
const FILES = new Set(["index.html", "meta.json"]);

export function localPublisher(root: string): KpPublisher {
  const base = resolve(root, "kp");
  const dir = (slug: string) => { if (!SAFE.test(slug)) throw new Error("bad slug"); return join(base, slug); };
  return {
    async put(slug, files) {
      const d = dir(slug);
      await mkdir(d, { recursive: true, mode: 0o755 });
      for (const [name, body] of Object.entries(files)) {
        if (!FILES.has(name)) throw new Error(`file ${name} not allowed`);
        const tmp = join(d, `.${name}.tmp`);
        await writeFile(tmp, body, { mode: 0o644 });
        await rename(tmp, join(d, name));
      }
    },
    async remove(slug) { await rm(dir(slug), { recursive: true, force: true }); },
  };
}

let override: KpPublisher | null = null;
/** tests swap the publisher */
export function setKpPublisher(p: KpPublisher | null) { override = p; }
export function kpPublisher(): KpPublisher {
  if (override) return override;
  const local = process.env.KP_LOCAL_DIR;
  if (local) return localPublisher(local);
  return {
    put: async () => { throw new Error("Публікація КП на хостинг ще не підключена (потрібне «так» власника, див. docs/kp.md)"); },
    remove: async () => { throw new Error("Публікація КП на хостинг ще не підключена"); },
  };
}
