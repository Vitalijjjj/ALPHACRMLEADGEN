// «Аналітика» (Дашборд): воронка за джерелом і місяцем, гроші Контексту, КП, швидкість реакції. Pure functions over rows the
// server loads (analyticsServer.ts) — shared with the page and the tests; no server imports here.
//
// Rules:
//  • cohort: a lead counts in the month it CAME (createdAt); a step counts if the lead EVER reached it (stage history, jumps pass the
//    stages in between) — so «кваліфіковано → КП» is a real conversion, not today's snapshot;
//  • «оплачено» = the first income transaction / paid payment-schedule stage of the lead, or a won lead;
//  • money is READ from the cashflow (income transactions) and GAdsDaily, never written; revenue is counted by the transaction's
//    date (cash in the period), spend by the ad day — the same numbers the cashflow shows, nothing added twice;
//  • first contact = the first call recorded / uploaded in the CRM (LeadCall) or the first message sent FROM the CRM (ChatMessage
//    out with an author); its author is the lead's manager in the filters.

export const SOURCE_GROUPS = ["Контекст", "Таргет", "Органіка", "Прямий", "Інше"] as const;
export type SourceGroup = (typeof SOURCE_GROUPS)[number];

/** computed channel (LeadChannel) or «Джерело» → one of the 4 report sources (+ «Інше»: партнерка, рекомендація…) */
export function sourceGroup(channel: string | null | undefined, source: string | null | undefined): SourceGroup {
  const c = (channel ?? "").trim().toLowerCase();
  if (c === "google ads") return "Контекст";
  if (c.startsWith("meta")) return "Таргет";
  if (c.startsWith("органіка")) return "Органіка";
  if (c.startsWith("прямий")) return "Прямий";
  const s = (source ?? "").trim().toLowerCase();
  if (s === "контекст" || s === "сайт" || s === "google ads") return "Контекст";
  if (s === "таргет" || s === "instagram" || s === "facebook") return "Таргет";
  if (s.startsWith("органіка") || s === "seo") return "Органіка";
  if (!s || s.startsWith("прямий")) return "Прямий";
  return "Інше";
}

export const STEPS = ["leads", "qualified", "kp", "agreed", "invoice", "paid"] as const;
export type Step = (typeof STEPS)[number];
export const STEP_LABEL: Record<Step, string> = { leads: "Ліди", qualified: "Кваліфіковано", kp: "КП", agreed: "Попередньо погоджено", invoice: "Інвойс", paid: "Оплачено" };

export interface ALead {
  id: string;
  createdAt: string; // ISO
  src: SourceGroup;
  /** ISO of the first time each step was reached (null — never) */
  qAt: string | null; pAt: string | null; aAt: string | null; iAt: string | null; paidAt: string | null;
  /** first contact from the CRM */
  contactAt: string | null; contactBy: string | null; contactVia: "call" | "message" | null;
}
export interface APayment { leadId: string; date: string; uah: number }
export interface ASpend { date: string; uah: number }
export interface AKpPage { leadId: string; publishedAt: string | null; slides: string[] }
export interface AKpEvent { leadId: string; sid: string | null; kind: string; slide: number | null; key: string | null; at: string }

export interface Filters { from: string; to: string; source?: SourceGroup | ""; manager?: string | "" } // from / to: yyyy-mm-dd inclusive

const day = (iso: string) => iso.slice(0, 10);
const inRange = (iso: string | null, f: Pick<Filters, "from" | "to">) => !!iso && day(iso) >= f.from && day(iso) <= f.to;
export const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);

/** the leads of the filter: came in the period, of the source, first contacted by the manager («—» = nobody yet) */
export function filterLeads(leads: ALead[], f: Filters): ALead[] {
  return leads.filter((l) => inRange(l.createdAt, f) && (!f.source || l.src === f.source) && (!f.manager || (f.manager === "—" ? !l.contactBy : l.contactBy === f.manager)));
}

const reached = (l: ALead): Record<Step, boolean> => {
  const paid = !!l.paidAt, inv = paid || !!l.iAt, agr = inv || !!l.aAt, kp = agr || !!l.pAt;
  return { leads: true, qualified: kp || !!l.qAt, kp, agreed: agr, invoice: inv, paid };
};

export type Counts = Record<Step, number>;
const zero = (): Counts => ({ leads: 0, qualified: 0, kp: 0, agreed: 0, invoice: 0, paid: 0 });
export interface FunnelRow { month: string; src: SourceGroup | "Усі"; c: Counts }

/** month × source rows (+ «Усі» per month and a total row with month «Разом»), sorted by month */
export function funnel(leads: ALead[]): FunnelRow[] {
  const map = new Map<string, FunnelRow>();
  const add = (month: string, src: FunnelRow["src"], r: Record<Step, boolean>) => {
    const k = `${month}|${src}`;
    const row = map.get(k) ?? { month, src, c: zero() };
    for (const s of STEPS) if (r[s]) row.c[s]++;
    map.set(k, row);
  };
  for (const l of leads) {
    const r = reached(l), m = l.createdAt.slice(0, 7);
    add(m, l.src, r); add(m, "Усі", r); add("Разом", l.src, r); add("Разом", "Усі", r);
  }
  const order = (s: FunnelRow["src"]) => (s === "Усі" ? 99 : SOURCE_GROUPS.indexOf(s));
  return [...map.values()].sort((a, b) => (a.month === b.month ? order(a.src) - order(b.src) : a.month === "Разом" ? 1 : b.month === "Разом" ? -1 : a.month.localeCompare(b.month)));
}

/** step-to-step conversions of a row: qualified/leads, kp/qualified, … and the whole funnel paid/leads */
export function conversions(c: Counts): { step: Step; v: number | null }[] {
  return STEPS.slice(1).map((s, i) => ({ step: s, v: ratio(c[s], c[STEPS[i]]) }));
}

export interface Money {
  spendUah: number;
  ctx: { leads: number; qualified: number; paid: number; perLead: number | null; perQualified: number | null; perSale: number | null };
  revenue: { src: SourceGroup; uah: number; payments: number }[];
  revenueTotal: number;
}

/** spend of the period (Google Ads) → price of a Контекст lead / qualified / sale; revenue of the period by the lead's source */
export function money(leads: ALead[], allLeads: ALead[], spend: ASpend[], payments: APayment[], f: Filters): Money {
  const spendUah = spend.filter((s) => inRange(s.date, f)).reduce((a, s) => a + s.uah, 0);
  const ctx = leads.filter((l) => l.src === "Контекст");
  const q = ctx.filter((l) => reached(l).qualified).length, p = ctx.filter((l) => reached(l).paid).length;
  const per = (n: number) => (spendUah > 0 && n > 0 ? spendUah / n : null);
  // revenue: cash of the period from leads of the source / manager filter, whenever the lead came
  const byId = new Map(allLeads.map((l) => [l.id, l]));
  const rev = new Map<SourceGroup, { uah: number; payments: number }>();
  for (const pay of payments) {
    if (!inRange(pay.date, f)) continue;
    const l = byId.get(pay.leadId);
    if (!l) continue;
    if (f.source && l.src !== f.source) continue;
    if (f.manager && (f.manager === "—" ? !!l.contactBy : l.contactBy !== f.manager)) continue;
    const r = rev.get(l.src) ?? { uah: 0, payments: 0 };
    r.uah += pay.uah; r.payments++;
    rev.set(l.src, r);
  }
  const revenue = SOURCE_GROUPS.filter((s) => rev.has(s)).map((s) => ({ src: s, ...rev.get(s)! }));
  return {
    spendUah,
    ctx: { leads: ctx.length, qualified: q, paid: p, perLead: per(ctx.length), perQualified: per(q), perSale: per(p) },
    revenue, revenueTotal: revenue.reduce((a, r) => a + r.uah, 0),
  };
}

export interface KpStats {
  published: number; opened: number; sessions: number;
  avgDepth: number | null; // average share of the deck seen in a session (0…1)
  priceShare: number | null; // sessions that reached the price slide
  paid: number; kpToPaid: number | null;
  stops: { key: string; n: number }[]; // the last slide of sessions that did not reach the end (top 5)
}

/** КП of the filtered leads published in the period: opens, depth, price, payment, where people stop */
export function kpStats(leads: ALead[], pages: AKpPage[], events: AKpEvent[]): KpStats {
  const ids = new Set(leads.map((l) => l.id));
  const byLead = new Map(leads.map((l) => [l.id, l]));
  // a КП counts for the leads of the filter (they came in the period) — published any time
  const pub = pages.filter((p) => ids.has(p.leadId) && p.publishedAt);
  const pubIds = new Set(pub.map((p) => p.leadId));
  const slidesOf = new Map(pub.map((p) => [p.leadId, p.slides]));
  const ev = events.filter((e) => pubIds.has(e.leadId));
  const opened = new Set(ev.filter((e) => e.kind === "open").map((e) => e.leadId)).size;
  const sess = new Map<string, { leadId: string; max: number; keys: Set<string>; lastKey: string | null }>();
  for (const e of [...ev].sort((a, b) => a.at.localeCompare(b.at))) {
    const k = `${e.leadId}|${e.sid ?? "-"}`;
    const s = sess.get(k) ?? { leadId: e.leadId, max: 1, keys: new Set<string>(), lastKey: null };
    if (e.kind === "slide" && e.slide) { if (e.slide >= s.max) { s.max = e.slide; s.lastKey = e.key; } if (e.key) s.keys.add(e.key); }
    sess.set(k, s);
  }
  const list = [...sess.values()];
  const depth = list.map((s) => { const n = slidesOf.get(s.leadId)?.length ?? 0; return n > 0 ? Math.min(1, s.max / n) : null; }).filter((x): x is number => x !== null);
  const stops = new Map<string, number>();
  for (const s of list) {
    const deck = slidesOf.get(s.leadId) ?? [];
    if (deck.length && s.max >= deck.length) continue; // saw the whole deck
    const key = s.lastKey ?? deck[s.max - 1] ?? deck[0] ?? "cover";
    stops.set(key, (stops.get(key) ?? 0) + 1);
  }
  const paid = pub.filter((p) => byLead.get(p.leadId)?.paidAt).length;
  return {
    published: pub.length, opened, sessions: list.length,
    avgDepth: depth.length ? depth.reduce((a, b) => a + b, 0) / depth.length : null,
    priceShare: ratio(list.filter((s) => s.keys.has("price")).length, list.length),
    paid, kpToPaid: ratio(paid, pub.length),
    stops: [...stops].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key)).slice(0, 5),
  };
}

export interface SpeedRow { by: string; kind: "manager" | "source"; leads: number; contacted: number; medianMin: number | null; in15: number | null; in60: number | null }

const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** lead → first contact from the CRM, by manager and by source (minutes; contacted before the lead was created counts as 0) */
export function speed(leads: ALead[], names: Record<string, string> = {}): SpeedRow[] {
  const row = (by: string, kind: SpeedRow["kind"], ls: ALead[]): SpeedRow => {
    const mins = ls.filter((l) => l.contactAt).map((l) => Math.max(0, (Date.parse(l.contactAt!) - Date.parse(l.createdAt)) / 60_000));
    return { by, kind, leads: ls.length, contacted: mins.length, medianMin: median(mins), in15: ratio(mins.filter((m) => m <= 15).length, ls.length), in60: ratio(mins.filter((m) => m <= 60).length, ls.length) };
  };
  const out: SpeedRow[] = [];
  const mgr = new Map<string, ALead[]>();
  for (const l of leads) { const k = l.contactBy ?? "—"; mgr.set(k, [...(mgr.get(k) ?? []), l]); }
  for (const [k, ls] of [...mgr].sort((a, b) => b[1].length - a[1].length)) out.push(row(k === "—" ? "Ще не звʼязались" : names[k] ?? k, "manager", ls));
  for (const s of SOURCE_GROUPS) { const ls = leads.filter((l) => l.src === s); if (ls.length) out.push(row(s, "source", ls)); }
  return out;
}

// ── CSV (Excel in Ukrainian locale: «;» and a BOM) ──
const cell = (v: string | number | null) => {
  const s = v === null ? "" : typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(2).replace(".", ",")) : v;
  // a formula-looking cell (=, +, -, @) would run in Excel — prefix it
  const safe = /^[=+\-@\t\r]/.test(s) && typeof v !== "number" ? `'${s}` : s;
  return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const pct = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 10);

export function toCsv(rows: FunnelRow[], m: Money | null, kp: KpStats, sp: SpeedRow[]): string {
  const L: (string | number | null)[][] = [];
  L.push(["Воронка"], ["Місяць", "Джерело", ...STEPS.map((s) => STEP_LABEL[s]), ...STEPS.slice(1).map((s) => `→ ${STEP_LABEL[s]}, %`), "Ліди → оплата, %"]);
  for (const r of rows) L.push([r.month, r.src, ...STEPS.map((s) => r.c[s]), ...conversions(r.c).map((c) => pct(c.v)), pct(ratio(r.c.paid, r.c.leads))]);
  if (m) {
    L.push([], ["Гроші (₴)"], ["Витрати Google Ads", m.spendUah], ["Ціна ліда Контекст", m.ctx.perLead], ["Ціна кваліфікованого", m.ctx.perQualified], ["Ціна продажу", m.ctx.perSale]);
    L.push(["Виручка за джерелом", "₴", "оплат"]);
    for (const r of m.revenue) L.push([r.src, r.uah, r.payments]);
  }
  L.push([], ["КП"], ["Опубліковано", kp.published], ["Відкрили", kp.opened], ["Сесій", kp.sessions], ["Середня глибина, %", pct(kp.avgDepth)], ["Дійшли до ціни, %", pct(kp.priceShare)], ["КП → оплата, %", pct(kp.kpToPaid)]);
  for (const s of kp.stops) L.push([`Зупинка: ${s.key}`, s.n]);
  L.push([], ["Швидкість реакції"], ["Хто / джерело", "Тип", "Ліди", "Звʼязались", "Медіана, хв", "≤15 хв, %", "≤60 хв, %"]);
  for (const r of sp) L.push([r.by, r.kind === "manager" ? "менеджер" : "джерело", r.leads, r.contacted, r.medianMin === null ? null : Math.round(r.medianMin), pct(r.in15), pct(r.in60)]);
  return "\uFEFF" + L.map((r) => r.map(cell).join(";")).join("\r\n") + "\r\n";
}
