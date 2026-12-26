// Published КП on the local «hosting» (php:8.3-apache, localhost:8089) at 390×844 as an iPhone: real swipes (CDP scroll
// gestures), the progress bar, slide tracking via api/kp-track.php, buttons, the «Обговорити» form. /api/lead is answered in the
// browser (page.route) — nothing reaches the site's lead handler or any messenger.
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
const URL_ = process.argv[2], OUT = process.argv[3];
mkdirSync(OUT, { recursive: true });
const log = []; const ok = (c, m) => { log.push(`${c ? "ok  " : "FAIL"} ${m}`); if (!c) process.exitCode = 1; };
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
  const page = await ctx.newPage();
  const track = []; let leadBody = null;
  page.on("request", (r) => { if (r.url().endsWith("/api/kp-track")) track.push(JSON.parse(r.postData() || "{}")); });
  const trackOk = [];
  page.on("response", (r) => { if (r.url().endsWith("/api/kp-track")) trackOk.push(r.status()); });
  await page.route("**/api/lead", (r) => { leadBody = JSON.parse(r.request().postData() || "{}"); r.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' }); });
  const resp = await page.goto(URL_, { waitUntil: "networkidle" });
  ok(resp.status() === 200, `сторінка відкрилась: ${resp.status()}`);
  const n = await page.locator("section.s").count();
  ok(n >= 10, `${n} слайдів`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(overflow <= 0, `без горизонтального скролу (${overflow}px)`);
  await page.screenshot({ path: `${OUT}/m-01.png` });
  const cdp = await ctx.newCDPSession(page);
  const bar = () => page.evaluate(() => parseFloat(document.querySelector(".bar").style.width));
  const b0 = await bar();
  // swipe through every slide (finger up = next), screenshot each landing
  let shots = 1, stuck = 0;
  for (let i = 0; i < 40 && stuck < 2; i++) {
    const y0 = await page.evaluate(() => scrollY);
    await cdp.send("Input.synthesizeScrollGesture", { x: 195, y: 600, yDistance: -500, gestureSourceType: "touch", speed: 1200 });
    await page.waitForTimeout(500);
    const y1 = await page.evaluate(() => scrollY);
    if (y1 === y0) { stuck++; continue; }
    stuck = 0; shots++;
    await page.screenshot({ path: `${OUT}/m-${String(shots).padStart(2, "0")}.png` });
  }
  const b1 = await bar();
  ok(b1 > b0 && b1 >= 99, `смуга прогресу ${b0.toFixed(0)}% → ${b1.toFixed(0)}%`);
  ok(await page.evaluate(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 2), "свайпами дійшли до кінця");
  // tap targets ≥ 44px
  const small = await page.evaluate(() => [...document.querySelectorAll("a,button,input")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height < 40; }).map((e) => (e.textContent || e.getAttribute("placeholder") || e.tagName).trim().slice(0, 30)));
  ok(small.length === 0, `кнопки/поля не нижчі 40px${small.length ? ": " + small.join(", ") : ""}`);
  const tel = await page.locator('[data-click="phone"]').first().getAttribute("href");
  ok(/^tel:\+\d{10,}$/.test(tel ?? ""), `кнопка телефону: tel:+…`);
  const more = page.locator('[data-click="more_projects"]').first();
  ok(/^https:\/\//.test((await more.getAttribute("href")) ?? ""), "«Переглянути більше проєктів» веде на сайт");
  // form
  const f = page.locator("[data-kp-form]");
  await f.scrollIntoViewIfNeeded();
  await f.locator('button[type="submit"]').tap();
  await page.waitForTimeout(400);
  ok(leadBody === null, "порожній телефон — не надсилається (required)");
  await f.locator('input[name="name"]').fill("Тест");
  await f.locator('input[name="phone"]').fill("+380 00 000 00 00");
  await page.screenshot({ path: `${OUT}/m-form-filled.png` });
  await f.locator('button[type="submit"]').tap();
  await page.waitForFunction(() => document.querySelector("[data-kp-form] .msg").textContent.length > 0, null, { timeout: 5000 });
  const msg = await f.locator(".msg").textContent();
  ok(/Дякуємо/.test(msg), `форма: «${msg}»`);
  ok(leadBody?.form === "kp" && leadBody?.source === "КП" && /^kp-/.test(leadBody?.lead_id ?? ""), "заявка з форми має form=kp, source=КП, lead_id kp-…");
  await page.screenshot({ path: `${OUT}/m-form-sent.png` });
  await page.waitForTimeout(800);
  const evs = track.map((t) => t.ev + (t.target ? ":" + t.target : ""));
  ok(evs.includes("open") && evs.filter((e) => e === "slide").length >= 5 && evs.includes("click:discuss"), `трекінг: open, ${evs.filter((e) => e === "slide").length} slide, click:discuss; dev=${track[0]?.dev}`);
  ok(trackOk.length > 0 && trackOk.every((s) => s === 204 || s === 200), `api/kp-track відповідає ${[...new Set(trackOk)].join(",")}`);
} catch (e) { ok(false, String(e).slice(0, 300)); }
finally { writeFileSync(`${OUT}/result.txt`, log.join("\n") + "\n"); console.log(log.join("\n")); await browser.close(); }
