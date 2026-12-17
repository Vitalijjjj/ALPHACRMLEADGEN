import { NextRequest, NextResponse } from "next/server";
import { icsFor, icsOk } from "@/lib/ownerBotServer";

// «.ics» of a meeting from the owner bot's message. Opened from Telegram (no CRM session), so the link is signed
// (HMAC of lead + meeting time); it stops working when the meeting is moved. Holds only «Зустріч #N · Імʼя» and the time.
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const lead = p.get("lead") ?? "", t = Number(p.get("t")), sig = p.get("sig") ?? "";
  if (!lead || !Number.isFinite(t) || !icsOk(lead, t, sig)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const ics = await icsFor(lead, t);
  if (!ics) return NextResponse.json({ error: "Зустріч перенесено або скасовано" }, { status: 404 });
  return new NextResponse(ics, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="meeting.ics"`, "Cache-Control": "no-store" } });
}
