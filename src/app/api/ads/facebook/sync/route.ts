import { NextRequest, NextResponse } from "next/server";
import { getAccess } from "@/lib/accessServer";
import { runAdsFeedSync } from "@/lib/adsFeedServer";
import { runGoogleAdsSync } from "@/lib/gadsFeedServer";

// 60 s on purpose: no route of the CRM asks for more (the plan's limit for longer runs is not confirmed).
export const maxDuration = 60;

// Google Sheet «FB → CRM» → AdDaily. Vercel cron (GET with `Authorization: Bearer $CRON_SECRET`) once a day,
// or the owner's «Оновити» button (POST). Idempotent: the days present in the sheet are rewritten as a whole.
//
// Daily pipeline, step 1 of 2 (the Vercel cron limit — no separate cron): the sheets. FB sheet, then the Google sheets
// («Google → CRM», «Google запити», «GA зміни», «GA аудит…») if there is time left in this 60 s.
// Step 2 («Що горить» + Telegram) runs in /api/ads/facebook/export half an hour later, with its own 60 s.
// The button (POST) keeps doing only the FB sync, as before.
const GOOGLE_ONLY_IF_BEFORE_MS = 30_000;

async function who(req: NextRequest): Promise<"cron" | "owner" | null> {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") === `Bearer ${secret}`) return "cron";
  const access = await getAccess();
  return access?.owner ? "owner" : null;
}

async function run(req: NextRequest) {
  const started = Date.now();
  const caller = await who(req);
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const r = await runAdsFeedSync();
  const status = r.ok ? 200 : r.error?.includes("не підключено") ? 400 : 502;
  if (caller !== "cron") return NextResponse.json(r, { status });
  // a failing Google step never turns the cron red; if the FB part was slow, step 2 catches the Google sheets up
  const google = Date.now() - started < GOOGLE_ONLY_IF_BEFORE_MS
    ? await runGoogleAdsSync().then((g) => ({ ok: g.ok, error: g.error })).catch((e) => ({ ok: false, error: e instanceof Error ? e.message.slice(0, 200) : "помилка" }))
    : { ok: false, skipped: "мало часу — доробить крок 2" };
  return NextResponse.json({ ...r, google }, { status });
}

export const GET = run;
export const POST = run;
