import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema } from "@/lib/db";
import { requireAccess } from "@/lib/messenger/adapter";
import { wipeConfirmOk, wipeLeadData } from "@/lib/leadWipeServer";

// POST { confirm: "<назва ліда>" } — «Видалити переписку і записи цього клієнта» (запит клієнта). Лише власник. Лід лишається.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { access, error } = await requireAccess();
  if (error) return error;
  if (!access.isAdmin || access.isBot) return NextResponse.json({ error: "Лише власник може видаляти переписку і записи клієнта" }, { status: 403 });
  const { id } = await params;
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id }, select: { name: true, number: true } });
  if (!lead) return NextResponse.json({ error: "Угоду не знайдено" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as { confirm?: unknown };
  if (!wipeConfirmOk(lead, b.confirm)) return NextResponse.json({ error: "Назва ліда не збігається — нічого не видалено" }, { status: 422 });
  const r = await wipeLeadData(id, access.name);
  return NextResponse.json({ ok: true, ...r });
}
