// FTPS publisher with a fake FTP client (no network): env parsing, strict TLS options, upload order via temp names, safe slugs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ftpsEnv, ftpsPublisher, kpSiteFiles, type FtpsEnv } from "@/lib/kpPublisher";

const SLUG = "A".repeat(40);
function fake() {
  const log: string[] = [];
  let access: Record<string, unknown> = {};
  const c = {
    access: async (o: Record<string, unknown>) => { access = o; log.push("access"); },
    close: () => log.push("close"),
    ensureDir: async (p: string) => { log.push(`cd ${p}`); },
    cd: async () => {},
    uploadFrom: async (src: NodeJS.ReadableStream, dst: string) => { let s = ""; for await (const ch of src) s += ch.toString(); log.push(`put ${dst} ${s.length}`); },
    rename: async (a: string, b: string) => { log.push(`mv ${a} ${b}`); },
    remove: async (p: string) => { log.push(`rm ${p}`); },
    removeDir: async (p: string) => { log.push(`rmdir ${p}`); if (p.endsWith("B".repeat(40))) throw Object.assign(new Error("550 No such file"), { code: 550 }); },
  };
  return { c, log, access: () => access };
}

test("ftpsEnv: needs host, user and password; defaults; CA as PEM or base64", () => {
  assert.equal(ftpsEnv({ KP_FTP_HOST: "ftp.example.com", KP_FTP_USER: "kp" }), null);
  const e = ftpsEnv({ KP_FTP_HOST: " ftp.example.com ", KP_FTP_USER: "kp", KP_FTP_PASSWORD: "x" })!;
  assert.deepEqual({ ...e }, { host: "ftp.example.com", port: 21, user: "kp", password: "x", root: "/", servername: undefined, ca: undefined });
  const pem = "-----BEGIN CERTIFICATE-----\nAAA\n-----END CERTIFICATE-----";
  assert.equal(ftpsEnv({ KP_FTP_HOST: "h", KP_FTP_USER: "u", KP_FTP_PASSWORD: "p", KP_FTP_CA: Buffer.from(pem).toString("base64") })!.ca, pem);
  assert.equal(ftpsEnv({ KP_FTP_HOST: "h", KP_FTP_USER: "u", KP_FTP_PASSWORD: "p", KP_FTP_CA: pem.replace(/\n/g, "\\n") })!.ca, pem);
  assert.equal(ftpsEnv({ KP_FTP_HOST: "h", KP_FTP_USER: "u", KP_FTP_PASSWORD: "p", KP_FTP_ROOT: "/kp/" })!.root, "/kp");
});

test("ftpsPublisher: explicit TLS, certificate always verified; temp name → rename, index.php last; remove ignores a missing folder", async () => {
  const f = fake();
  const cfg: FtpsEnv = { host: "ftp.example.com", port: 21, user: "kp", password: "x", root: "/" };
  const p = ftpsPublisher(cfg, async () => f.c);
  await p.put(SLUG, kpSiteFiles(SLUG, "<!doctype html><p>hi</p>", { v: 1 }));
  const a = f.access();
  assert.equal(a.secure, true);
  assert.deepEqual(a.secureOptions, { rejectUnauthorized: true, servername: "ftp.example.com", ca: undefined, minVersion: "TLSv1.2" });
  assert.deepEqual(f.log.filter((l) => !l.startsWith("put ")), ["access", `cd /${SLUG}`,
    "rm meta.php", "mv .meta.php.tmp meta.php", "rm page.php", "mv .page.php.tmp page.php", "rm index.php", "mv .index.php.tmp index.php", "close"]);
  // an IP host: no servername (Node forbids it), the IP is checked against the certificate
  const g = fake();
  await ftpsPublisher({ ...cfg, host: "127.0.0.1" }, async () => g.c).put(SLUG, { "index.php": "x" });
  assert.equal((g.access().secureOptions as Record<string, unknown>).servername, undefined);
  await ftpsPublisher(cfg, async () => f.c).remove("B".repeat(40));
  await assert.rejects(ftpsPublisher(cfg, async () => f.c).put("../etc", { "index.php": "x" }), /bad slug/);
  await assert.rejects(ftpsPublisher(cfg, async () => f.c).put(SLUG, { ".htaccess": "x" }), /not allowed/);
});
