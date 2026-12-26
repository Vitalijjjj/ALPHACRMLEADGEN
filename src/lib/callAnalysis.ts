// AI analysis of a call (the owner's AI bot, via the Bot API). Pure: the JSON schema the bot returns, validation, and how each field
// maps onto the lead. NOTHING is written into the lead without the owner: every field is a suggestion — «Застосувати / Відхилити / Редагувати».

export type PageBlock = { name: string; blocks: string[] };
// КП-чернетка: усі поля — рядки (власник править їх як текст). Списки — через « | », пари «назва — опис».
//   headline «Сайт, після якого хочеться їхати» · hook «заявки в Telegram» · concept «Сайт, що ловить момент» · audience — абзац
//   steps «Спершу відчуття — Відео й кадри… | Потім довіра — … | Одразу дія — …» · blockNotes «Лікарі — фото й досвід… | …»
//   feature «Програма: День 1 — Прибуття | День 2 — …» · extras «Каталог: окрема сторінка з усіма… | Фільтр | Картки»
export type KpDraft = { problem?: string; solution?: string; structure?: string; timeline?: string; price?: string; paymentStages?: string; headline?: string; hook?: string; concept?: string; audience?: string; steps?: string; blockNotes?: string; feature?: string; extras?: string };
export const KP_DRAFT_FIELDS = ["problem", "solution", "structure", "timeline", "price", "paymentStages", "headline", "hook", "concept", "audience", "steps", "blockNotes", "feature", "extras"] as const;
export type Analysis = {
  needs?: string[]; niche?: string; siteType?: string; pages?: PageBlock[]; languages?: string[]; budget?: string; deadline?: string;
  objections?: string[]; competitors?: string[]; nextStep?: string; summary?: string; kpDraft?: KpDraft;
};
export const ANALYSIS_FIELDS = ["summary", "needs", "niche", "siteType", "pages", "languages", "budget", "deadline", "objections", "competitors", "nextStep", "kpDraft"] as const;
export type AnalysisField = (typeof ANALYSIS_FIELDS)[number];

export const FIELD_LABEL: Record<AnalysisField, string> = {
  summary: "Підсумок розмови", needs: "Потреби", niche: "Ніша", siteType: "Тип сайту", pages: "Структура сайту (сторінки / блоки)",
  languages: "Мови сайту", budget: "Бюджет", deadline: "Терміни", objections: "Заперечення", competitors: "Конкуренти / референси",
  nextStep: "Наступний крок", kpDraft: "Чернетка КП",
};
/** where an applied value goes: a Lead column, a task (nextStep), or only the analysis record (used by the КП) */
export const FIELD_TARGET: Record<AnalysisField, { column?: "niche" | "service" | "siteStructure" | "languages" | "budget" | "projectDeadline"; task?: true; note?: true }> = {
  summary: { note: true }, needs: {}, niche: { column: "niche" }, siteType: { column: "service" }, pages: { column: "siteStructure" },
  languages: { column: "languages" }, budget: { column: "budget" }, deadline: { column: "projectDeadline" }, objections: {}, competitors: {},
  nextStep: { task: true }, kpDraft: {},
};

const s = (v: unknown, max = 2000) => (typeof v === "string" ? v.replace(/\s+\n/g, "\n").trim().slice(0, max) : "");
const list = (v: unknown, max = 30, len = 400) => (Array.isArray(v) ? v.map((x) => s(x, len)).filter(Boolean).slice(0, max) : typeof v === "string" && v.trim() ? [s(v, len)] : []);

/** the bot may send a КП-draft list as an array / object: [{title,text}] · {name: text} · {title, items[]} → «a — b | c — d» */
function joinDraft(v: unknown): unknown {
  const pair = (x: unknown): string => {
    if (typeof x === "string") return x.trim();
    if (!x || typeof x !== "object") return "";
    const o = x as Record<string, unknown>;
    const a = String(o.title ?? o.name ?? o.t ?? "").trim(), b = String(o.text ?? o.desc ?? o.d ?? "").trim();
    return a && b ? `${a} — ${b}` : a || b;
  };
  if (Array.isArray(v)) return v.map(pair).filter(Boolean).join(" | ");
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.items)) { const head = [String(o.title ?? "").trim(), String(o.text ?? "").trim()].filter(Boolean).join(": "); const items = o.items.map(pair).filter(Boolean).join(" | "); return head ? `${head}${items ? ` | ${items}` : ""}`.replace(/^([^:|]+)$/, "$1:") : items; }
    return Object.entries(o).map(([a, b]) => (typeof b === "string" && b.trim() ? `${a} — ${b.trim()}` : a)).join(" | ");
  }
  return v;
}

/** the bot's JSON → a clean Analysis + the list of problems (unknown keys are ignored, wrong types reported) */
export function parseAnalysis(raw: unknown): { ok: true; data: Analysis; warnings: string[] } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Очікується JSON-об'єкт з полями розбору" };
  const r = raw as Record<string, unknown>;
  const w: string[] = [];
  const d: Analysis = {};
  for (const k of ["niche", "siteType", "budget", "deadline", "nextStep"] as const) if (r[k] != null) { const v = s(r[k], 500); if (v) d[k] = v; else w.push(`${k}: очікується рядок`); }
  if (r.summary != null) { const v = s(r.summary, 3000); if (v) d.summary = v; else w.push("summary: очікується рядок"); }
  for (const k of ["needs", "languages", "objections", "competitors"] as const) if (r[k] != null) { const v = list(r[k]); if (v.length) d[k] = v; }
  if (Array.isArray(r.pages)) {
    const pages = r.pages.slice(0, 40).flatMap((p): PageBlock[] => {
      if (typeof p === "string" && p.trim()) return [{ name: s(p, 120), blocks: [] }];
      if (!p || typeof p !== "object") return [];
      const name = s((p as PageBlock).name, 120);
      return name ? [{ name, blocks: list((p as PageBlock).blocks, 40, 160) }] : [];
    });
    if (pages.length) d.pages = pages;
  } else if (r.pages != null) w.push("pages: очікується масив { name, blocks[] }");
  if (r.kpDraft && typeof r.kpDraft === "object") {
    const k = r.kpDraft as Record<string, unknown>;
    const kp: KpDraft = {};
    for (const f of KP_DRAFT_FIELDS) { const v = s(joinDraft(k[f]), 3000); if (v) kp[f] = v; }
    if (Object.keys(kp).length) d.kpDraft = kp;
  }
  if (!Object.keys(d).length) return { ok: false, error: "Жодного поля розбору: summary, needs, niche, siteType, pages, languages, budget, deadline, objections, competitors, nextStep, kpDraft" };
  return { ok: true, data: d, warnings: w };
}

export const KP_DRAFT_LABEL: Record<keyof KpDraft, string> = { problem: "Проблема", solution: "Рішення", structure: "Структура", timeline: "Терміни", price: "Ціна", paymentStages: "Етапи оплати", headline: "Заголовок", hook: "Фішка", concept: "Ідея", audience: "Аудиторія", steps: "Кроки", blockNotes: "Описи блоків", feature: "Фішка ніші", extras: "Далі, за потреби" };

/** a value as the text the owner sees / edits */
export function fieldText(f: AnalysisField, v: unknown): string {
  if (v == null) return "";
  if (f === "pages") return (v as PageBlock[]).map((p) => (p.blocks.length ? `${p.name}: ${p.blocks.join(", ")}` : p.name)).join("\n");
  if (f === "kpDraft") {
    const k = v as KpDraft;
    const L = KP_DRAFT_LABEL;
    return (Object.keys(L) as (keyof KpDraft)[]).filter((x) => k[x]).map((x) => `${L[x]}: ${k[x]}`).join("\n");
  }
  if (Array.isArray(v)) return v.join("\n");
  return String(v);
}
/** the owner's edited text → the value again */
export function fieldFromText(f: AnalysisField, text: string): unknown {
  const t = text.trim();
  if (f === "pages") return t.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const [n, b] = l.split(/:([^]*)/); return { name: n.trim(), blocks: (b ?? "").split(",").map((x) => x.trim()).filter(Boolean) }; });
  if (f === "kpDraft") {
    const map = Object.fromEntries(Object.entries(KP_DRAFT_LABEL).map(([k, l]) => [l.toLowerCase(), k as keyof KpDraft])) as Record<string, keyof KpDraft>;
    const k: KpDraft = {};
    for (const l of t.split("\n")) { const [n, v] = l.split(/:([^]*)/); const key = map[n.trim().toLowerCase()]; if (key && v?.trim()) k[key] = v.trim(); }
    return k;
  }
  if (["needs", "languages", "objections", "competitors"].includes(f)) return t.split("\n").map((x) => x.trim()).filter(Boolean);
  return t;
}
/** what goes into the Lead column on «Застосувати» */
export function columnValue(f: AnalysisField, v: unknown): string {
  if (f === "languages") return (v as string[]).join(", ");
  return fieldText(f, v);
}

export type Decision = { state: "applied" | "rejected"; value?: unknown; at: string; by: string | null };
export type Decisions = Partial<Record<AnalysisField, Decision>>;

/** the confirmed facts of a lead (newest analysis first wins) — what the КП may use */
export function confirmedFacts(rows: { data: Analysis; decisions: Decisions }[]): Partial<Record<AnalysisField, unknown>> {
  const out: Partial<Record<AnalysisField, unknown>> = {};
  for (const r of rows) for (const f of ANALYSIS_FIELDS) {
    const d = r.decisions[f];
    if (d?.state === "applied" && out[f] === undefined) out[f] = d.value ?? r.data[f];
  }
  return out;
}

/** the event text for the bot docs: an example of the expected answer */
export const ANALYSIS_EXAMPLE: Analysis = {
  summary: "Олена має магазин квітів у Львові і продає через Instagram. Хоче сайт-каталог з оформленням замовлення. Головне — заявки з Google. Бюджет до 600 €. Потрібно до середини лютого. Порівнює нас з конструктором Tilda. Домовились надіслати КП до п'ятниці.",
  needs: ["заявки з Google", "каталог букетів з цінами", "оплата онлайн"], niche: "квіти", siteType: "АІ каталог",
  pages: [{ name: "Головна", blocks: ["Перший екран", "Хіти", "Відгуки", "Доставка"] }, { name: "Каталог", blocks: ["Фільтри", "Картки товарів"] }],
  languages: ["uk", "en"], budget: "до 600 €", deadline: "до 15.02", objections: ["дорожче за Tilda"], competitors: ["https://example-flowers.com"],
  nextStep: "Надіслати КП до п'ятниці", kpDraft: { problem: "Замовлення лише через Direct", solution: "Сайт-каталог з кошиком", structure: "Головна, Каталог, Доставка, Контакти", timeline: "3–4 тижні", price: "від 550 €", paymentStages: "50 € на старті → 50% після 2 блоків → 50% після готового сайту" },
};
