// Usage: copy next to playwright-core (ESM resolves from the script folder), then: node kp-demo-shots.mjs <html dir from kp-demo-render.ts> <out dir> <names…>
// round2: PDF (print mode) + per-slide screenshots at 1440 + the whole deck at 390 (real responsive layout, not a scaled PDF)
import { chromium } from "playwright-core";
import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
const [IN, OUT, ...names] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const report = {};
try {
  for (const n of names) {
    const dir = `${OUT}/${n}`; mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(dir)) if (f.endsWith(".png")) unlinkSync(`${dir}/${f}`);
    const pr = await browser.newPage();
    await pr.goto(`file://${IN}/${n}.print.html`, { waitUntil: "networkidle" });
    await pr.evaluate(() => document.fonts.ready);
    await pr.pdf({ path: `${OUT}/KP-${n}.pdf`, preferCSSPageSize: true, printBackground: true });
    await pr.close();
    const d = await browser.newPage({ viewport: { width: 1440, height: 810 } });
    await d.goto(`file://${IN}/${n}.site.html`, { waitUntil: "networkidle" });
    await d.evaluate(() => document.fonts.ready);
    const frames = await d.$$(".f");
    // overflow: any slide whose content is taller than the frame
    const over = await d.$$eval(".f", (fs) => fs.map((f, i) => { const inn = f.querySelector(".in"); return inn.scrollHeight > inn.clientHeight + 2 ? i + 1 : 0; }).filter(Boolean));
    const fill = await d.$$eval(".f", (fs) => fs.map((f) => { const r = f.getBoundingClientRect(); let maxB = 0; f.querySelectorAll(".in *").forEach((e) => { const b = e.getBoundingClientRect(); if (b.height && b.width) maxB = Math.max(maxB, b.bottom); }); return Math.round(((maxB - r.top) / r.height) * 100); }));
    for (let i = 0; i < frames.length; i++) await frames[i].screenshot({ path: `${dir}/s-${String(i + 1).padStart(2, "0")}.png` });
    await d.close();
    const m = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await m.goto(`file://${IN}/${n}.site.html`, { waitUntil: "networkidle" });
    await m.evaluate(() => document.fonts.ready);
    const minFont = await m.$$eval(".in p, .in span, .in strong, .in li, .in cite", (es) => { let lo = 99, el = ""; for (const e of es) { if (!e.textContent.trim() || e.closest(".k,.unit,.no,.bar3,.tr small,.ft")) continue; const fs = parseFloat(getComputedStyle(e).fontSize); if (fs < lo) { lo = fs; el = e.className || e.tagName; } } return { lo, el }; });
    const cols = await m.$$eval(".grid,.two,.row4,.map,.stats,.cov.has", (es) => Math.max(...es.map((e) => getComputedStyle(e).gridTemplateColumns.split(" ").length)));
    const wide = await m.evaluate(() => document.documentElement.scrollWidth > 392);
    const mf = await m.$$(".s");
    for (let i = 0; i < mf.length; i++) await mf[i].screenshot({ path: `${dir}/phone-${String(i + 1).padStart(2, "0")}.png` });
    await m.close();
    report[n] = { slides: frames.length, overflow: over, fillPct: fill, phone: { minFont, maxCols: cols, horizontalScroll: wide } };
    console.log(n, "ok");
  }
} finally { await browser.close(); }
writeFileSync(`${OUT}/layout-check.json`, JSON.stringify(report, null, 1));
