import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { SeoError, addKey, hideKey } from "@/lib/seoServer";

const fail = (e: unknown) => {
  if (e instanceof SeoError) return NextResponse.json({ error: e.message }, { status: 400 });
  throw e;
};

// «＋ запит» у групі «Ключових запитів»
export async function POST(req: NextRequest) {
  const gate = await requireAccess("dash_seo");
  if ("error" in gate) return gate.error;
  const { groupId, query } = await req.json();
  try { await addKey(String(groupId ?? ""), String(query ?? "")); } catch (e) { return fail(e); }
  return NextResponse.json({ ok: true });
}

// «прибрати» ключ (ховається, щоб не повертався)
export async function DELETE(req: NextRequest) {
  const gate = await requireAccess("dash_seo");
  if ("error" in gate) return gate.error;
  const id = new URL(req.url).searchParams.get("id");
  if (id) await hideKey(id);
  return NextResponse.json({ ok: true });
}
