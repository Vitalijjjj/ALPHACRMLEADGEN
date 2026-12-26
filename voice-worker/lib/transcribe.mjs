// whisper.cpp (whisper-cli) + ffmpeg. Language: Ukrainian by default; if whisper detects ru / pl / en on the first 30 s — that one.
// The time-stamped segments are the «репліки» (whisper.cpp does not tell the speakers apart; the text keeps the order and time).
import { spawn } from "node:child_process";
import { readFileSync, rmSync, existsSync } from "node:fs";
import { buildPrompt } from "./prompt.mjs";

const LANGS = ["uk", "ru", "pl", "en"];

function run(bin, args, { onLine, timeoutMs = 3 * 3600_000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    // a hung whisper / ffmpeg is killed; the job then fails and can be retried
    const t = setTimeout(() => { p.kill("SIGKILL"); reject(new Error(`${bin.split("/").pop()}: завис (довше ${Math.round(timeoutMs / 60_000)} хв)`)); }, timeoutMs);
    let out = "", err = "";
    const feed = (d, isErr) => { const t = d.toString(); if (isErr) err += t; else out += t; if (onLine) for (const l of t.split(/\r?\n/)) if (l) onLine(l); };
    p.stdout.on("data", (d) => feed(d, false));
    p.stderr.on("data", (d) => feed(d, true));
    p.on("error", (e) => { clearTimeout(t); reject(e); });
    p.on("close", (code) => clearTimeout(t) || (code === 0 ? resolve({ out, err }) : reject(new Error(`${bin.split("/").pop()} exit ${code}: ${err.slice(-300)}`))));
  });
}

/** seconds of audio (ffprobe-free: ffmpeg prints Duration) */
export async function probeSeconds(ffmpeg, file) {
  try { await run(ffmpeg, ["-hide_banner", "-i", file]); } catch (e) {
    const m = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(String(e.message));
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return null;
}

export function parseWhisperJson(text) {
  const j = JSON.parse(text);
  return (j.transcription ?? []).map((s) => ({ start: (s.offsets?.from ?? 0) / 1000, end: (s.offsets?.to ?? 0) / 1000, text: String(s.text ?? "").trim() })).filter((s) => s.text);
}

/**
 * file → { segments, language, durationSec, model, prompt }. onProgress(0..99).
 * cfg: { whisper, model, ffmpeg, threads, fake, noPrompt? }; hint: { name, niche } of the lead (→ the initial prompt)
 */
export async function transcribe(file, cfg, onProgress = () => {}, hint = null) {
  if (cfg.fake) {
    onProgress(50);
    return { language: "uk", durationSec: 62, model: "fake", segments: [
      { start: 0, end: 4.2, text: "Добрий день, це Артур з AlphaDigital." },
      { start: 4.2, end: 11.8, text: "Вітаю! Мені потрібен сайт-каталог для квіткового магазину у Львові." },
      { start: 11.8, end: 19.5, text: "Бюджет до шестисот євро, хочемо до середини лютого." },
    ] };
  }
  for (const [what, p] of [["whisper-cli", cfg.whisper], ["модель", cfg.model], ["ffmpeg", cfg.ffmpeg]]) if (!p || !existsSync(p)) throw new Error(`Немає ${what} (${p || "не задано"}) — запусти voice-worker/setup.sh`);
  const wav = `${file}.16k.wav`;
  const base = `${file}.out`;
  try {
    await run(cfg.ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-i", file, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav]);
    const durationSec = await probeSeconds(cfg.ffmpeg, wav);
    // language: detect on the start, keep it only if it is one of ours (else Ukrainian)
    let language = "uk";
    try {
      const d = await run(cfg.whisper, ["-m", cfg.model, "-f", wav, "-l", "auto", "-dl", "-t", String(cfg.threads)]);
      const m = /auto-detected language: (\w+)/.exec(d.err + d.out);
      if (m && LANGS.includes(m[1])) language = m[1];
    } catch { /* detection is optional */ }
    const prompt = cfg.noPrompt ? "" : buildPrompt(hint ?? {}, language);
    await run(cfg.whisper, ["-m", cfg.model, "-f", wav, "-l", language, "-t", String(cfg.threads), "-oj", "-of", base, "-pp", ...(prompt ? ["--prompt", prompt] : [])], {
      timeoutMs: Math.max(30 * 60_000, (durationSec ?? 3600) * 2000),
      onLine: (l) => { const m = /progress\s*=\s*(\d+)%/.exec(l); if (m) onProgress(Math.min(99, Number(m[1]))); },
    });
    const segments = parseWhisperJson(readFileSync(`${base}.json`, "utf8"));
    return { segments, language, durationSec, model: cfg.model.split("/").pop().replace(/^ggml-|\.bin$/g, ""), prompt };
  } finally {
    rmSync(wav, { force: true }); rmSync(`${base}.json`, { force: true });
  }
}
