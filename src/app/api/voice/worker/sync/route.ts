import { NextRequest, NextResponse } from "next/server";
import { checkWorkerAuth, workerSync } from "@/lib/voiceServer";
import { onTranscriptReady } from "@/lib/callAnalysisServer";

// The Mac transcription worker (voice-worker/): statuses + transcripts in, retries / drops out. Bearer VOICE_WORKER_SECRET.
// No session here: the worker is not a CRM user. The audio itself never comes to this route.
export async function POST(req: NextRequest) {
  if (!checkWorkerAuth(req.headers.get("authorization"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "JSON" }, { status: 400 });
  return NextResponse.json(await workerSync(body, new Date(), onTranscriptReady));
}
