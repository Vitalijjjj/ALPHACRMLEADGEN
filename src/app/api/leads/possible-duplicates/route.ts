import { NextResponse } from "next/server";
import { requireAccess } from "@/lib/accessServer";
import { listGroups, listMerges } from "@/lib/possibleDuplicatesServer";

export const maxDuration = 30;

// «Можливі дублі»: групи лідів з однаковим телефоном / Telegram серед тих, кого бачить користувач, і об'єднання, які ще можна скасувати (30 днів). Лише читає.
export async function GET() {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  const [groups, merged] = await Promise.all([listGroups(gate.access, gate.settings), listMerges(gate.access, gate.settings)]);
  return NextResponse.json({ groups, merged });
}
