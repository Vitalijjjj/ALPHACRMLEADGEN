import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema } from "@/lib/db";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { KP_OFF_TEXT, kpCard, kpLangCard, kpPublishEnabled, publishKp, setKpLang, setKpOptions, unpublishKp } from "@/lib/kpServer";
import { parseKpLang } from "@/lib/kp";

async function gate(id: string, action: "view" | "edit") {
  const g = await requireAccess();
  if ("error" in g) return { error: g.error } as const;
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id }, select: { funnelId: true } });
  if (!lead) return { error: NextResponse.json({ error: "Угоду не знайдено" }, { status: 404 }) } as const;
  if (!canLead(g.access, g.settings, lead.funnelId, action)) return { error: forbidden() } as const;
  return { ok: true } as const;
}

// GET — the КП of the lead: link, status, PIN on/off, lifetime, views («Відкрито N разів…»).
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await gate(id, "view");
  if ("error" in g) return g.error;
  return NextResponse.json({ kp: await kpCard(id), lang: await kpLangCard(id), enabled: kpPublishEnabled() });
}

// POST { action: "publish" | "unpublish" | "options" | "lang", pin?, ttlDays?, lang? (uk|pl|en|ru, null = automatic) } — «Оновити КП», «Зняти з публікації», PIN / термін дії.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await gate(id, "edit");
  if ("error" in g) return g.error;
  const b = (await req.json().catch(() => ({}))) as { action?: string; pin?: string | null; ttlDays?: number; lang?: string | null };
  // Вимикач КП: поки публікація — окремий етап, змінювати КП нічого
  if (!kpPublishEnabled() && b.action !== "lang") return NextResponse.json({ error: KP_OFF_TEXT, enabled: false }, { status: 409 });
  try {
    if (b.action === "publish") {
      const r = await publishKp(id, { reason: "manual" });
      if (!r.ok) return NextResponse.json({ error: "missing" in r && r.missing ? `КП не створено: бракує ${r.missing.join(", ")}` : r.error, missing: "missing" in r ? r.missing : undefined, kp: await kpCard(id) }, { status: 422 });
    } else if (b.action === "unpublish") {
      if (!(await unpublishKp(id))) return NextResponse.json({ error: "КП ще немає" }, { status: 404 });
    } else if (b.action === "options") {
      const r = await setKpOptions(id, { pin: b.pin === undefined ? undefined : b.pin === null || b.pin === "" ? null : String(b.pin), ttlDays: b.ttlDays === undefined ? undefined : Number(b.ttlDays) });
      if (!r.ok) return NextResponse.json({ error: "error" in r ? r.error : "Не вдалося", kp: await kpCard(id) }, { status: 422 });
    } else if (b.action === "lang") {
      const lang = b.lang == null || b.lang === "" ? null : parseKpLang(b.lang);
      if (b.lang && !lang) return NextResponse.json({ error: "Мова КП: uk | pl | en | ru" }, { status: 400 });
      await setKpLang(id, lang);
    } else return NextResponse.json({ error: "action: publish | unpublish | options | lang" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.slice(0, 300) : "Помилка" }, { status: 502 });
  }
  return NextResponse.json({ kp: await kpCard(id), lang: await kpLangCard(id), enabled: kpPublishEnabled() });
}
