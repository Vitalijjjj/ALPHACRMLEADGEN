import { NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { listGroups } from "@/lib/possibleDuplicatesServer";

export const maxDuration = 30;

// «Можливі дублі»: групи лідів з однаковим телефоном / Telegram серед тих, кого бачить користувач. Лише читає.
export async function GET() {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  return NextResponse.json({ groups: await listGroups(gate.access, gate.settings) });
}
