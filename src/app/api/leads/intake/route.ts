import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { intakeLead, parseIntake } from "@/lib/leadIntakeServer";

export const maxDuration = 30;

// Public webhook: a form submission → a CRM lead, right away. Facebook Lead Ads (Make / Zapier / own script),
// site forms, anything that can POST. Auth: LEAD_WEBHOOK_SECRET in the `x-webhook-secret` header or `?key=`.
// Body: JSON or form-urlencoded, flat keys (name, phone, email, campaign_name, campaign_id, adset_id, ad_id,
// meta_lead_id / leadgen_id, form_id, platform, created_time, utm_*, gclid, fbclid, page_url, source) or Meta's field_data.
// Everything else goes to the lead's comment. See docs/lead-intake.md.
function authorized(req: NextRequest): boolean {
  const secret = process.env.LEAD_WEBHOOK_SECRET?.trim();
  if (!secret) return false;
  const got = req.headers.get("x-webhook-secret") ?? new URL(req.url).searchParams.get("key") ?? "";
  const a = Buffer.from(got);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readBody(req: NextRequest): Promise<Record<string, unknown> | null> {
  const type = req.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
      const f = await req.formData();
      return Object.fromEntries([...f.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
    }
    const j = await req.json();
    return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readBody(req);
  if (!body) return NextResponse.json({ error: "Тіло запиту має бути JSON-об'єктом або формою" }, { status: 400 });
  const r = await intakeLead(parseIntake(body), "webhook");
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 422 });
  return NextResponse.json(r, { status: r.created ? 201 : 200 });
}
