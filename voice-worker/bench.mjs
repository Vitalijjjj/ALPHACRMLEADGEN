// How long a 30-minute call takes on this Mac: transcribes BENCH_FILE (any audio, ideally 3–5 min of speech) and scales the time.
// Run by the owner after setup.sh: BENCH_FILE=~/call.m4a npm run bench
import { transcribe } from "./lib/transcribe.mjs";
import { cfg } from "./worker.mjs";
const f = process.env.BENCH_FILE;
if (!f) { console.error("BENCH_FILE=<шлях до аудіо> npm run bench"); process.exit(1); }
const t0 = Date.now();
const r = await transcribe(f, { ...cfg, fake: false });
const s = (Date.now() - t0) / 1000;
const rt = (r.durationSec ?? 0) / s;
console.log(`модель ${r.model}, мова ${r.language}: ${Math.round(r.durationSec ?? 0)} с аудіо за ${s.toFixed(0)} с (${rt.toFixed(1)}× реального часу)`);
console.log(`оцінка для 30 хв: ≈ ${Math.ceil(1800 / rt / 60)} хв`);
