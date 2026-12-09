import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { deletePosition, deleteQuery, positionHistory, updateQuery } from "@/lib/seoServer";

// One tracked query: history (GET), «відстежуємо» / page / note (PATCH), delete the query (DELETE)
// or one position entry (DELETE ?position=<id>).
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAccess("dash_seo");
  if ("error" in gate) return gate.error;
  const h = await positionHistory((await params).id);
  return h ? NextResponse.json(h) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAccess("dash_seo");
  if ("error" in gate) return gate.error;
  const body = await req.json();
  await updateQuery((await params).id, { active: body.active, page: body.page, note: body.note });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAccess("dash_seo");
  if ("error" in gate) return gate.error;
  const pos = new URL(req.url).searchParams.get("position");
  if (pos) await deletePosition(pos);
  else {
    if (!gate.access.owner) return NextResponse.json({ error: "Повністю видалити запит може лише власник" }, { status: 403 });
    await deleteQuery((await params).id);
  }
  return NextResponse.json({ ok: true });
}
