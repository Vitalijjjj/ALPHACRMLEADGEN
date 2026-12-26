// Text check of a КП: what the client reads must have no glued words, no missing spaces, no cut phrases,
// no notes meant for us and no jargon. Pure — used by scripts/qa/kp-texts.ts and tests/kpTextQa.test.ts.

export type TextIssue = { slide: string; kind: "glued" | "space" | "cut" | "internal" | "jargon" | "lowercase"; text: string };

// brand / product names written in CamelCase on purpose
const CAMEL_OK = /^(?:AlphaDigital|TransBud|WhatsApp|YouTube|TikTok|LinkedIn|InPost|iPhone|iPad|OGlab|PayPal|GitHub|WordPress|OpenAI|ChatGPT|DICTATOR|AxiomEU|IvanCars|BudMajster|McDonald)$/;
const CUT_END = /(?:^|\s)(?:і|й|та|з|із|в|у|на|до|для|або|чи|що|і\s|и|в|с|из|для|или|что|i|w|z|ze|na|do|dla|oraz|lub|że|and|or|the|of|to|for|with|a)$/iu;
const INTERNAL = /підтвердите|підтвердить клієнт|подтвердите|potwierdzisz|potwierdzicie|only what you confirm|уточнити|уточнить|do ustalenia|\bTODO\b|\bTBD\b|\bлише для нас\b/iu;
const JARGON = /\b(?:hero|CTA|footer|USP|lead ?magnet|above the fold)\b/i;

/** the visible text pieces of slide HTML (each text node separately: a tag between two words is not «glued») */
export function textNodes(html: string): string[] {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<\/?mark>/g, "").split(/<[^>]+>/).map((s) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim()).filter(Boolean);
}

/** allow: the client's own names (a brand like «БудМайстер» is CamelCase on purpose) */
export function checkText(slide: string, s: string, allow: string[] = []): TextIssue[] {
  const out: TextIssue[] = [];
  const push = (kind: TextIssue["kind"]) => out.push({ slide, kind, text: s.slice(0, 120) });
  // «транспортуGdy» — a lower-case letter right before an upper-case one inside a word (brands excepted)
  for (const w of s.split(/[\s«»"„”()/·|,.:;!?—–-]+/u)) if (/\p{Ll}\p{Lu}/u.test(w) && !CAMEL_OK.test(w) && !allow.some((a) => a.includes(w)) && !/^[\p{Lu}\d]+$/u.test(w)) { push("glued"); break; }
  // «Сайт,після», «:Gdy» — no space after punctuation (not in numbers, times, links, e-mails)
  if (/[\p{L}»)][,;:!?](?=[\p{L}«(])/u.test(s.replace(/https?:\/\/\S+|\S+@\S+|\b[\w.-]+\.(?:ua|com|pl|net)\b/g, ""))) push("space");
  // a phrase cut in the middle: ends with a preposition / conjunction or a dangling dash / comma
  if (s.length > 12 && (CUT_END.test(s) || /[,—–:]$/u.test(s))) push("cut");
  if ((s.match(/«/g) ?? []).length !== (s.match(/»/g) ?? []).length) push("cut");
  if (INTERNAL.test(s)) push("internal");
  if (JARGON.test(s)) push("jargon");
  return out;
}

/** descriptions are full sentences: from a capital letter */
export function checkSentence(slide: string, s: string): TextIssue[] {
  const v = s.trim();
  return v && /^\p{Ll}/u.test(v) ? [{ slide, kind: "lowercase", text: v.slice(0, 120) }] : [];
}
