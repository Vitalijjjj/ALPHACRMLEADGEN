import { NextRequest, NextResponse } from "next/server";
import { checkTrackAuth, trackKp } from "@/lib/kpServer";

// КП views from the site: the browser talks only to the site (alphadigitalua.com/api/kp-track); kp-track.php forwards server to
// server with x-kp-secret = KP_TRACK_SECRET. No IP is sent or stored.
export async function POST(req: NextRequest) {
  if (!checkTrackAuth(req.headers.get("x-kp-secret"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "JSON" }, { status: 400 });
  const r = await trackKp(body as Record<string, unknown>);
  return r.status === 204 ? new NextResponse(null, { status: 204 }) : NextResponse.json({ error: r.status === 404 ? "unknown" : "bad" }, { status: r.status });
}
