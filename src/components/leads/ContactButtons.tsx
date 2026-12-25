"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Phone } from "lucide-react";
import MessengerIcon from "@/components/ui/MessengerIcon";
import { useDropPanel } from "@/components/ui/useDropPanel";
import { contactHref, fillTemplate, hasKpLink, normalizeContactTemplates, templatesFor, type ContactChannel, type ContactTemplates } from "@/lib/contactLinks";
import { useKpLink } from "@/components/leads/useKpLink";

export const CONTACT_TEMPLATES_KEY = ["contact-templates"];
export function useContactTemplates() {
  return useQuery({
    queryKey: CONTACT_TEMPLATES_KEY, staleTime: 60_000,
    queryFn: async (): Promise<ContactTemplates> => {
      const r = await fetch("/api/settings/contact-templates");
      return normalizeContactTemplates(r.ok ? await r.json() : null);
    },
  });
}

type LeadLike = { id: string; name?: string | null; phone?: string | null; telegram?: string | null };

/** log the click (LeadAction + timeline); never blocks the link */
function logClick(leadId: string, channel: ContactChannel, template?: string, after?: () => void) {
  void fetch(`/api/leads/${leadId}/contact`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ channel, template }), keepalive: true })
    .then(() => after?.()).catch(() => {});
}

// Header buttons of the lead card: Telegram / WhatsApp (with a first-message template) / Viber / «Подзвонити».
// A button is hidden when the lead has no phone / username for it. Opening the app is the browser's job — the CRM sends nothing.
export default function ContactButtons({ lead, btn, onLogged }: { lead: LeadLike; btn: string; onLogged?: () => void }) {
  const tpl = useContactTemplates();
  const [menu, setMenu] = useState<"telegram" | "whatsapp" | null>(null);
  const anchors = { telegram: useRef<HTMLButtonElement>(null), whatsapp: useRef<HTMLButtonElement>(null) };
  const hrefs = {
    telegram: contactHref("telegram", lead), whatsapp: contactHref("whatsapp", lead),
    viber: contactHref("viber", lead), call: contactHref("call", lead),
  };
  const open = (ch: ContactChannel, href: string, template?: string, text?: string) => {
    logClick(lead.id, ch, template, onLogged);
    // t.me/+number takes no text: the template goes to the clipboard, paste it into the chat
    if (text && ch === "telegram" && href.includes("t.me/+")) void navigator.clipboard?.writeText(text).catch(() => {});
    if (href.startsWith("http")) window.open(href, "_blank", "noopener,noreferrer");
    else window.location.href = href;
    setMenu(null);
  };
  return (
    <>
      {hrefs.call && (
        <a href={hrefs.call} title="Подзвонити" aria-label="Подзвонити" className={btn} onClick={() => logClick(lead.id, "call", undefined, onLogged)}><Phone size={14} /></a>
      )}
      {(["telegram", "whatsapp"] as const).map((ch) => hrefs[ch] && (
        <button key={ch} ref={anchors[ch]} type="button" className={btn} aria-haspopup="menu" aria-expanded={menu === ch}
          title={ch === "telegram" ? "Telegram — вибрати шаблон" : "WhatsApp — вибрати шаблон"}
          onClick={() => setMenu(menu === ch ? null : ch)}>
          <MessengerIcon channel={ch === "telegram" ? "Telegram" : "WhatsApp"} size={11} />
        </button>
      ))}
      {hrefs.viber && (
        <a href={hrefs.viber} title="Viber" aria-label="Viber" className={btn} onClick={() => logClick(lead.id, "viber", undefined, onLogged)}>
          <MessengerIcon channel="Viber" size={11} />
        </a>
      )}
      {menu && (
        <TemplateMenu anchor={anchors[menu]} channel={menu} lead={lead} templates={tpl.data ?? null}
          onPick={(text, name) => open(menu, contactHref(menu, lead, text)!, name, text)} onClose={() => setMenu(null)} />
      )}
    </>
  );
}

function TemplateMenu({ anchor, channel, lead, templates, onPick, onClose }: {
  anchor: React.RefObject<HTMLButtonElement | null>; channel: "telegram" | "whatsapp"; lead: LeadLike; templates: ContactTemplates | null;
  onPick: (text: string, name?: string) => void; onClose: () => void;
}) {
  const pos = useDropPanel(anchor, true, 360);
  const kp = useKpLink(lead.id);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key, true); };
  }, [anchor, onClose]);
  if (!pos) return null;
  const list = templates ? templatesFor(templates, channel, kp.lang) : [];
  return createPortal(
    <div ref={box} role="menu" style={{ position: "fixed", top: pos.top, left: pos.left, width: pos.width, maxHeight: Math.min(pos.maxHeight, 420) }}
      className="z-[80] overflow-y-auto rounded-xl border border-white/[0.1] bg-[var(--surface)] shadow-2xl p-1.5">
      <div className="px-2 py-1.5 text-[11px] uppercase tracking-wide text-[var(--text-dim)]">{channel === "telegram" ? "Telegram" : "WhatsApp"} — перше повідомлення</div>
      {list.map((t) => {
        const text = fillTemplate(t.text, { name: lead.name, kpUrl: kp.url });
        const noKp = !kp.url && hasKpLink(t.text);
        return (
          <button key={t.id} role="menuitem" type="button" onClick={() => onPick(text, t.name)}
            className="w-full text-left rounded-lg px-2.5 py-2 hover:bg-white/[0.06] cursor-pointer transition-colors">
            <span className="flex items-center gap-1.5 text-[13px] text-[var(--text)]"><span className="text-[10px] font-semibold uppercase text-[var(--text-dim)]">{t.lang ?? "uk"}</span>{t.name}</span>
            <span className="block text-xs text-[var(--text-muted)] line-clamp-2 whitespace-pre-wrap">{text}</span>
            {noKp && <span className="block text-[11px] text-amber-300/90 mt-0.5">КП ще не опубліковано — посилання не підставиться</span>}
          </button>
        );
      })}
      <button role="menuitem" type="button" onClick={() => onPick("")}
        className="w-full text-left rounded-lg px-2.5 py-2 hover:bg-white/[0.06] cursor-pointer text-[13px] text-[var(--text-muted)]">Без тексту — просто відкрити чат</button>
      {channel === "telegram" && !/^[A-Za-z]/.test((lead.telegram ?? "").replace(/^@/, "")) && (
        <p className="px-2.5 pb-1.5 text-[11px] text-[var(--text-dim)]">За номером Telegram не підставляє текст: шаблон скопіюється — встав його в чат.</p>
      )}
    </div>,
    document.body,
  );
}
