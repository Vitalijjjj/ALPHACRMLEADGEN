// Usage: (cd a folder with playwright-core installed) node scripts/qa/kp-editor.mjs <worktree>/.env.local <lead number> <out dir>
// КП editor in the LOCAL test CRM (localhost:3002, crm_chat_test) as the test admin from the worktree .env.local (values never
// printed). Steps: open «КП» → edit text on 3 slides → off / on → order → «Скинути до AI-версії» → «Скачати PDF». Each step is
// checked through the editor API and screenshotted (the lead card of a demo lead only — no lists with other leads).
import { chromium } from "playwright-core";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";

const ENV = Object.fromEntries(readFileSync(process.argv[2], "utf8").split("\n").map((l) => /^([A-Z_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]));
const LEAD_NO = process.argv[3], OUT = process.argv[4], B = "http://localhost:3002";
mkdirSync(OUT, { recursive: true });
const log = [];
const ok = (c, m) => { log.push(`${c ? "ok  " : "FAIL"} ${m}`); if (!c) process.exitCode = 1; };

let page;
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  page = await ctx.newPage();
  page.on("dialog", (d) => d.accept());
  await page.goto(`${B}/login`);
  await page.fill('input[name="email"]', ENV.ADMIN_EMAIL ?? "");
  await page.fill('input[name="password"]', ENV.ADMIN_PASSWORD ?? "");
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }), page.click('button[type="submit"]')]);
  ok(true, "вхід тестовим адміном");

  const docResp = page.waitForResponse((r) => /\/api\/leads\/[^/]+\/kp\/doc$/.test(new URL(r.url()).pathname) && r.request().method() === "GET", { timeout: 60000 });
  await page.goto(`${B}/leads/${LEAD_NO}`);
  await page.getByRole("button", { name: /^КП$/ }).first().click();
  const first = await docResp;
  const leadId = /\/api\/leads\/([^/]+)\/kp\/doc/.exec(first.url())[1];
  const doc = async () => (await page.request.get(`${B}/api/leads/${leadId}/kp/doc`)).json();
  const list = page.locator('ol[aria-label="Слайди КП"] > li > button');
  await list.first().waitFor();
  const frame = page.frameLocator('iframe[title="Слайд КП"]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/01-editor.png` });
  let d0 = await doc();
  ok(d0.slides.length >= 10, `редактор відкрився: ${d0.slides.length} слайдів`);

  const pick = async (type) => { const d = await doc(); const i = d.slides.findIndex((s) => s.type === type); await list.nth(i).click(); await page.waitForTimeout(700); return d.slides[i]; };
  const editIn = async (type, field, text) => {
    const s = await pick(type);
    const el = frame.locator(`[data-f="${field}"]`).first();
    await el.focus(); // the slide iframe is CSS-scaled; Playwright's click coordinates do not follow the transform
    await el.evaluate((n) => { const r = document.createRange(); r.selectNodeContents(n); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); });
    await page.keyboard.type(text);
    const saved = page.waitForResponse((r) => r.url().endsWith("/kp/doc") && r.request().method() === "POST");
    await page.keyboard.press("Enter");
    await saved;
    await page.waitForTimeout(600);
    const after = (await doc()).slides.find((x) => x.id === s.id);
    return after;
  };
  // 1. text on 3 slides
  const e1 = await editIn("cover", "title", "Сайт, після якого пацієнти записуються самі");
  ok(e1.edited, "обкладинка: заголовок змінено");
  await page.screenshot({ path: `${OUT}/02-edit-cover.png` });
  const e2 = await editIn("idea", "text", "Людина, яка шукає імплант, хоче за хвилину побачити лікаря, ціну і записатися без дзвінка.");
  ok(e2.edited, "«Ідея»: текст змінено");
  await page.screenshot({ path: `${OUT}/03-edit-idea.png` });
  const e3 = await editIn("timeline", "title", "До 21 дня — від брифу до запуску");
  ok(e3.edited, "«Етапи»: заголовок змінено");
  await page.screenshot({ path: `${OUT}/04-edit-timeline.png` });
  const preview = await (await page.request.get(`${B}/api/leads/${leadId}/kp/preview?mode=preview`)).text();
  ok(preview.includes("Сайт, після якого пацієнти записуються самі") && preview.includes("від брифу до запуску"), "правки видно в прев'ю КП");

  // 2. off / on
  const leads = await pick("leads");
  await page.locator('button[title="Вимкнути слайд"]').click(); await page.waitForTimeout(700);
  ok((await doc()).slides.find((x) => x.id === leads.id).on === false, "слайд «Заявки» вимкнено");
  await page.screenshot({ path: `${OUT}/05-slide-off.png` });
  const pv = await (await page.request.get(`${B}/api/leads/${leadId}/kp/preview?mode=preview`)).text();
  ok(!pv.includes('data-key="leads"'), "вимкненого слайда немає в КП");
  await page.locator('button[title="Увімкнути слайд"]').click(); await page.waitForTimeout(700);
  ok((await doc()).slides.find((x) => x.id === leads.id).on === true, "слайд увімкнено знову");

  // 3. order
  const before = (await doc()).slides.map((x) => x.type);
  await pick("why");
  await page.locator('button[title="Вище"]').click(); await page.waitForTimeout(700);
  const after = (await doc()).slides.map((x) => x.type);
  ok(after.indexOf("why") === before.indexOf("why") - 1, "«Чому ми» піднято на одну позицію");
  await page.screenshot({ path: `${OUT}/06-order.png` });
  await page.locator('button[title="Нижче"]').click(); await page.waitForTimeout(700);
  ok(JSON.stringify((await doc()).slides.map((x) => x.type)) === JSON.stringify(before), "порядок повернуто");

  // 4. reset to the AI version
  const cov = await pick("cover");
  await page.locator('button[title="Скинути до AI-версії"]').click(); await page.waitForTimeout(900);
  const covAfter = (await doc()).slides.find((x) => x.id === cov.id);
  ok(!covAfter.edited, "обкладинка: «Скинути до AI-версії» прибрало правку");
  const pv2 = await (await page.request.get(`${B}/api/leads/${leadId}/kp/preview?mode=preview`)).text();
  ok(!pv2.includes("Сайт, після якого пацієнти записуються самі"), "у КП знову AI-заголовок");
  await page.screenshot({ path: `${OUT}/07-reset.png` });

  // 5. «Скачати PDF»: the link opens the print view; headless prints it to a PDF (16:9 pages)
  const href = await page.locator('a[href*="/kp/preview?mode=print"]').getAttribute("href");
  ok(!!href, "кнопка «Скачати PDF» є");
  const p2 = await ctx.newPage();
  await p2.addInitScript(() => { window.print = () => {}; });
  await p2.goto(`${B}${href}`, { waitUntil: "networkidle" });
  await p2.pdf({ path: `${OUT}/08-download.pdf`, preferCSSPageSize: true, printBackground: true });
  const pdfSize = readFileSync(`${OUT}/08-download.pdf`).length;
  ok(pdfSize > 50_000, `PDF збережено (${Math.round(pdfSize / 1024)} КБ)`);
  await p2.close();
} catch (e) { await page?.screenshot({ path: `${OUT}/zz-fail.png` }).catch(() => {}); ok(false, `помилка: ${e instanceof Error ? e.message.split("\n")[0] : e}`); }
finally { await browser.close(); writeFileSync(`${OUT}/result.txt`, log.join("\n") + "\n"); console.log(log.join("\n")); }
