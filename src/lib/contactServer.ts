import { db, ensureSchema } from "@/lib/db";
import { canLead } from "@/lib/accessServer";
import { recordAction } from "@/lib/leadActionsServer";
import { CONTACT_ACTION, CONTACT_CHANNELS, type ContactChannel } from "@/lib/contactLinks";
import type { Access } from "@/lib/access";
import type { CrmSettings } from "@/lib/crmSettings";

/** a click on a contact button: timeline line + LeadAction («Написав у WhatsApp») + lastContact. Sends nothing anywhere. */
export async function logContactClick(access: Access, settings: CrmSettings, leadId: string, body: { channel?: unknown; template?: unknown }) {
  if (!CONTACT_CHANNELS.includes(body.channel as ContactChannel)) return { status: 400, error: "channel: telegram | whatsapp | viber | call" } as const;
  const ch = body.channel as ContactChannel;
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id: leadId }, select: { id: true, funnelId: true } });
  if (!lead) return { status: 404, error: "Угоду не знайдено" } as const;
  if (!canLead(access, settings, lead.funnelId, "edit")) return { status: 403, error: "Немає доступу" } as const;
  const a = CONTACT_ACTION[ch];
  const tpl = typeof body.template === "string" && body.template.trim() ? ` · шаблон «${body.template.trim().slice(0, 80)}»` : "";
  await db.$transaction([
    db.activity.create({ data: { leadId, type: ch === "call" ? "CALL" : "MESSAGE", content: `${a.label}${tpl}` } }),
    db.lead.update({ where: { id: leadId }, data: { lastContact: new Date() } }),
  ]);
  await recordAction(leadId, a.kind, access.userId);
  return { status: 200, ok: true, label: a.label } as const;
}
