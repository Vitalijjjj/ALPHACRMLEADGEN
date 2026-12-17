import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireAccess } from "@/lib/accessServer";
import { db } from "@/lib/db";
import { KEYS, normalizeOwnerBot } from "@/lib/ownerBot";
import { getOwnerBot } from "@/lib/ownerBotServer";
import { getPeople, issueToken, revokeToken, savePeople, setTestMode, testMode, tokenInfo } from "@/lib/botAuthServer";
import { outboxStats, retryFailed } from "@/lib/botOutboxServer";

// Owner-only: Settings → Бот. Events for the AI bot (Setting ownerBot + ownerTimeZone + workdayStart), the token (shown ONCE on issue;
// only its hash is stored), the test mode, the people (Telegram id ↔ CRM user), the queue state.
async function owner() {
  const gate = await requireAccess();
  if ("error" in gate) return { error: gate.error } as const;
  if (!gate.access.owner) return { error: NextResponse.json({ error: "Лише власник" }, { status: 403 }) } as const;
  return { ok: true } as const;
}
async function view() {
  const users = await db.user.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  return { ...(await getOwnerBot()), token: await tokenInfo(), testMode: await testMode(), people: await getPeople(), users, queue: await outboxStats().catch(() => null) };
}

export async function GET() {
  const g = await owner(); if ("error" in g) return g.error;
  return NextResponse.json(await view());
}

// PUT — the settings; { people } and { testMode } may come with them
export async function PUT(req: NextRequest) {
  const g = await owner(); if ("error" in g) return g.error;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const s = normalizeOwnerBot({ tz: b.tz, workday: b.workdayStart, bot: b });
  const put = (key: string, value: Prisma.InputJsonValue) => db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  await put(KEYS.tz, s.tz);
  await put(KEYS.workday, s.workdayStart);
  await put(KEYS.bot, { enabled: s.enabled, quietFrom: s.quietFrom, quietTo: s.quietTo, prepaymentDays: s.prepaymentDays, push: s.push, clientText: s.clientText, stageTemplates: s.stageTemplates });
  if (Array.isArray(b.people)) await savePeople(b.people);
  if (typeof b.testMode === "boolean") await setTestMode(b.testMode);
  return NextResponse.json(await view());
}

// POST { action: "token" } → { newToken } (shown once) · { action: "revoke" } · { action: "retry" } (failed events again)
export async function POST(req: NextRequest) {
  const g = await owner(); if ("error" in g) return g.error;
  const b = (await req.json().catch(() => ({}))) as { action?: string };
  if (b.action === "token") { const t = await issueToken(); return NextResponse.json({ ...(await view()), newToken: t.token }); }
  if (b.action === "revoke") { await revokeToken(); return NextResponse.json(await view()); }
  if (b.action === "retry") { const n = await retryFailed(); return NextResponse.json({ ...(await view()), retried: n }); }
  return NextResponse.json({ error: "action: token | revoke | retry" }, { status: 400 });
}
