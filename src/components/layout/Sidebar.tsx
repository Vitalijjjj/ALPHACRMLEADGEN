"use client";

import Link from "next/link";
import Image from "next/image";
import { Fragment, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  LayoutDashboard, Users, CheckSquare,
  Bell, LogOut, X, Settings, Wallet, ChevronDown, Briefcase, Gem,
  PanelLeftClose, PanelLeftOpen, ArrowLeftToLine, Pin, MessageCircle,
} from "lucide-react";
import { useSidebarMode, type SidebarMode } from "@/lib/sidebarMode";
import { useMobileMenu } from "@/lib/useMobileMenu";
import { useAccess } from "@/lib/useAccess";
import { useCrmSettings } from "@/lib/useCrmSettings";
import { canPage, type PageKey } from "@/lib/access";
import { PNL_SECTIONS, pnlSection } from "@/components/finance/pnlNav";
import { DASH_TABS } from "@/components/dashboard/DashHeader";
import FxRate from "@/components/layout/FxRate";
import { useQuery } from "@tanstack/react-query";
import type { AdSettings } from "@/lib/adTypes";
import { isHiddenType, typeSlug } from "@/lib/paidTraffic";
import { useChatUnread, unreadLabel } from "@/components/chat/useChatUnread";

const nav: { key: PageKey; href: string; icon: typeof LayoutDashboard; label: string }[] = [
  { key: "crm",       href: "/leads",  icon: Users,           label: "CRM" },
  { key: "projects",  href: "/projects", icon: Briefcase,     label: "Проєкти" },
  { key: "cases",     href: "/cases",    icon: Gem,           label: "Кейси" },
  { key: "tasks",     href: "/tasks",  icon: CheckSquare,     label: "Задачі" },
  { key: "messages",  href: "/messages", icon: MessageCircle, label: "Повідомлення" },
  { key: "pushes",    href: "/pushes", icon: Bell,            label: "Пуші" },
];
// at the bottom, above «Вийти»
const settingsItem = { key: "settings" as PageKey, href: "/settings", icon: Settings, label: "Налаштування" };

function NavLink({ item, active, onClick, badge }: { item: typeof settingsItem; active: boolean; onClick?: () => void; badge?: number }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "10px 12px",
        borderRadius: 12,
        marginBottom: 2,
        fontSize: 14,
        fontWeight: 500,
        textDecoration: "none",
        transition: "all 0.15s",
        ...(active
          ? { background: "var(--accent)", color: "#000", boxShadow: "0 0 16px var(--accent-glow)" }
          : { color: "var(--text-muted)" }
        ),
      }}
    >
      <Icon size={15} />
      {item.label}
      {!!badge && (
        <span aria-label={`Непрочитаних: ${badge}`} style={{ marginLeft: "auto", minWidth: 18, height: 18, padding: "0 5px", borderRadius: 999, fontSize: 11, fontWeight: 700, lineHeight: "18px", textAlign: "center",
          ...(active ? { background: "#000", color: "var(--accent)" } : { background: "var(--accent)", color: "#000" }) }}>{unreadLabel(badge)}</span>
      )}
    </Link>
  );
}

// open/closed state of a sidebar group, kept in localStorage. The groups mount only after the role
// loads (client side), so reading storage in the initializer is safe.
function useNavGroup(key: string, fallback: () => boolean) {
  const [open, set] = useState<boolean>(() => {
    try { const v = localStorage.getItem(key); if (v !== null) return v === "1"; } catch {}
    return fallback();
  });
  const setOpen = (f: (v: boolean) => boolean) => set((v) => {
    const n = f(v);
    try { localStorage.setItem(key, n ? "1" : "0"); } catch {}
    return n;
  });
  return [open, setOpen] as const;
}

// «Трафік» inside «Дашборд»: the overview + one item per traffic type (Таргет, Контекст …) + SEO.
function PaidGroup({ path, label, Icon, onLinkClick, seo }: { path: string; label: string; Icon: typeof LayoutDashboard; onLinkClick?: () => void; seo?: { href: string; label: string; icon: typeof LayoutDashboard } }) {
  const inside = path === "/ads" || path.startsWith("/ads/") || (!!seo && path === seo.href);
  const [open, setOpen] = useNavGroup("nav-ads-open", () => inside);
  const shown = open || inside;
  const q = useQuery({
    queryKey: ["ad-settings"],
    queryFn: async (): Promise<AdSettings> => (await fetch("/api/ads/settings")).json(),
    staleTime: 60_000,
  });
  const link = (href: string, on: boolean, extra: React.CSSProperties = {}) => ({
    display: "flex", alignItems: "center", gap: 10, padding: "7px 10px", borderRadius: 10, marginBottom: 1,
    fontSize: 13, fontWeight: on ? 600 : 500, textDecoration: "none", transition: "all 0.15s",
    ...(on ? { background: "var(--accent)", color: "#000", boxShadow: "0 0 14px var(--accent-glow)" } : { color: "var(--text-muted)" }),
    ...extra,
  } as React.CSSProperties);
  return (
    <div>
      <div style={{ ...link("/ads", path === "/ads"), padding: 0, gap: 0 }}>
        <Link href="/ads" onClick={onLinkClick}
          style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 0 7px 10px", flex: 1, minWidth: 0, whiteSpace: "nowrap", color: "inherit", textDecoration: "none" }}>
          <Icon size={13} style={{ flexShrink: 0 }} />
          {label}
        </Link>
        <button onClick={() => setOpen((v) => !v)} aria-label={shown ? "Згорнути" : "Розгорнути"}
          style={{ background: "none", border: "none", cursor: "pointer", padding: "7px 8px", color: "inherit", display: "flex", opacity: 0.7 }}>
          <ChevronDown size={12} style={{ transform: shown ? "rotate(180deg)" : "none", transition: "transform 0.2s" }} />
        </button>
      </div>
      {shown && (
        <div style={{ margin: "1px 0 3px 15px", paddingLeft: 8, borderLeft: "1px solid rgba(255,255,255,0.08)" }}>
          {(q.data?.types ?? []).filter((t) => !isHiddenType(t.name)).map((t) => {
            const href = `/ads/${typeSlug(t.name)}`;
            const on = path === href || decodeURIComponent(path) === decodeURIComponent(href);
            return (
              <Link key={t.name} href={href} onClick={onLinkClick} style={link(href, on, { padding: "6px 10px", fontSize: 12.5 })}>
                <span style={{ width: 7, height: 7, borderRadius: 99, background: on ? "#000" : t.color, flexShrink: 0 }} />
                {t.name}
              </Link>
            );
          })}
          {seo && (() => {
            const on = path === seo.href;
            const SeoIcon = seo.icon;
            return (
              <Link href={seo.href} onClick={onLinkClick} style={link(seo.href, on, { padding: "6px 10px", fontSize: 12.5 })}>
                <SeoIcon size={12} style={{ flexShrink: 0, marginLeft: -2.5 }} />
                {seo.label}
              </Link>
            );
          })()}
        </div>
      )}
    </div>
  );
}

// «Дашборд» — Огляд / Ліди і конверсії / Реклама; opens by itself while you are inside it.
function DashGroup({ path, onLinkClick, allowed }: { path: string; onLinkClick?: () => void; allowed: (k: PageKey) => boolean }) {
  const items = DASH_TABS.filter((t) => allowed(t.page));
  const current = items.find((t) => path === t.href || (t.href === "/ads" && path.startsWith("/ads/")))?.href ?? null;
  const inside = !!current;
  // remembered per browser; first time — open only on tall screens (on a 13" laptop it pushed «Облік» off-screen)
  const [open, setOpen] = useNavGroup("nav-dash-open", () => window.innerHeight >= 900);
  const shown = open || inside;
  if (!items.length) return null;
  return (
    <div style={{ marginBottom: 2 }}>
      <button
        onClick={() => setOpen((v) => !v)}
        style={{
          display: "flex", alignItems: "center", gap: 12, width: "100%", padding: "10px 12px", borderRadius: 12,
          fontSize: 14, fontWeight: 500, background: inside ? "rgba(201,140,10,0.10)" : "none", border: "none", cursor: "pointer",
          color: inside ? "var(--accent)" : "var(--text-muted)", transition: "all 0.15s",
        }}
      >
        <LayoutDashboard size={15} />
        Дашборд
        <ChevronDown size={14} style={{ marginLeft: "auto", transform: shown ? "rotate(180deg)" : "none", transition: "transform 0.2s" }} />
      </button>
      {shown && (
        <div style={{ margin: "2px 0 4px 19px", paddingLeft: 10, borderLeft: "1px solid rgba(255,255,255,0.08)" }}>
          {items.map((s) => {
            const Icon = s.icon;
            if (s.key === "ads") {
              const seo = items.find((x) => x.key === "seo");
              return <PaidGroup key={s.href} path={path} label={s.label} Icon={Icon} onLinkClick={onLinkClick} seo={seo && { href: seo.href, label: seo.label, icon: seo.icon }} />;
            }
            if (s.key === "seo" && items.some((x) => x.key === "ads")) return null; // shown inside «Трафік»
            const on = current === s.href;
            return (
              <Link key={s.href} href={s.href} onClick={onLinkClick}
                style={{
                  display: "flex", alignItems: "center", gap: 10, padding: "7px 10px", borderRadius: 10, marginBottom: 1,
                  fontSize: 13, fontWeight: on ? 600 : 500, textDecoration: "none", transition: "all 0.15s",
                  ...(on ? { background: "var(--accent)", color: "#000", boxShadow: "0 0 14px var(--accent-glow)" } : { color: "var(--text-muted)" }),
                }}>
                <Icon size={13} />
                {s.label}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

// «Облік» — the working finance sections (cashflow, payment schedule, accounts, team, subscriptions); opens by itself while you are inside it.
function PnlGroup({ path, onLinkClick, allowed }: { path: string; onLinkClick?: () => void; allowed: (k: PageKey) => boolean }) {
  const sections = PNL_SECTIONS.filter((s) => allowed(s.page));
  // the reports under /pnl (P&L, Фінансовий огляд, Проєкти) belong to «Дашборд»
  const inside = PNL_SECTIONS.some((s) => path === s.href || path.startsWith(`${s.href}/`));
  const [open, setOpen] = useNavGroup("nav-pnl-open", () => false);
  const shown = open || inside;
  const current = inside ? pnlSection(path).href : null;
  if (!sections.length) return null;
  return (
    <div style={{ marginBottom: 2 }}>
      <button
        onClick={() => setOpen((v) => !v)}
        style={{
          display: "flex", alignItems: "center", gap: 12, width: "100%", padding: "10px 12px", borderRadius: 12,
          fontSize: 14, fontWeight: 500, background: inside ? "rgba(201,140,10,0.10)" : "none", border: "none", cursor: "pointer",
          color: inside ? "var(--accent)" : "var(--text-muted)", transition: "all 0.15s",
        }}
      >
        <Wallet size={15} />
        Облік
        <ChevronDown size={14} style={{ marginLeft: "auto", transform: shown ? "rotate(180deg)" : "none", transition: "transform 0.2s" }} />
      </button>
      {shown && (
        <div style={{ margin: "2px 0 4px 19px", paddingLeft: 10, borderLeft: "1px solid rgba(255,255,255,0.08)" }}>
          {sections.map((s) => {
            const Icon = s.icon;
            const on = current === s.href;
            return (
              <Link key={s.href} href={s.href} onClick={onLinkClick}
                style={{
                  display: "flex", alignItems: "center", gap: 10, padding: "7px 10px", borderRadius: 10, marginBottom: 1,
                  fontSize: 13, fontWeight: on ? 600 : 500, textDecoration: "none", transition: "all 0.15s",
                  ...(on ? { background: "var(--accent)", color: "#000", boxShadow: "0 0 14px var(--accent-glow)" } : { color: "var(--text-muted)" }),
                }}>
                <Icon size={13} />
                {s.label}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

const glassStyle: React.CSSProperties = {
  background: "rgba(6, 6, 6, 0.98)",
  backdropFilter: "blur(28px) saturate(180%)",
  WebkitBackdropFilter: "blur(28px) saturate(180%)",
  borderRight: "1px solid rgba(255,255,255,0.07)",
  boxShadow: "4px 0 40px rgba(0,0,0,0.5), 1px 0 0 rgba(255,255,255,0.04) inset",
};

function NavContent({ onLinkClick, controls }: { onLinkClick?: () => void; controls?: React.ReactNode }) {
  const path = usePathname();
  const { access, loaded } = useAccess();
  const { settings } = useCrmSettings();
  // until the role is known show nothing extra (avoids flashing pages the user cannot open);
  // вкладки, сховані в «Налаштування → Доступи → Вкладки меню», не показуються нікому
  const allowed = (key: PageKey) => loaded && canPage(access, key) && !settings.hiddenPages.includes(key);
  const unreadTotal = useChatUnread(allowed("messages")).total;
  const isActive = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));

  return (
    <>
      {/* Logo */}
      <div style={{ padding: "24px 20px 20px", display: "flex", alignItems: "center", gap: 10 }}>
        <Image src="/logo.svg" alt="AlphaCRM" width={36} height={36} style={{ flexShrink: 0 }} />
        <div>
          <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", letterSpacing: "0.12em", textTransform: "uppercase" }}>
            Alpha
          </span>
          <span style={{ fontSize: 9, display: "block", fontWeight: 600, letterSpacing: "0.2em", textTransform: "uppercase", color: "var(--text-dim)", lineHeight: 1.2 }}>
            CRM
          </span>
        </div>
        {controls && <div style={{ marginLeft: "auto", display: "flex", gap: 2 }}>{controls}</div>}
      </div>

      {/* Menu label */}
      <div style={{ padding: "0 20px 6px" }}>
        <span style={{ fontSize: 9, fontWeight: 600, letterSpacing: "0.2em", textTransform: "uppercase", color: "var(--text-dim)" }}>
          Menu
        </span>
      </div>

      {/* Nav links */}
      <nav style={{ flex: 1, padding: "0 10px", overflowY: "auto" }}>
        {/* «Дашборд» (all reports) goes first */}
        {loaded && <DashGroup path={path} onLinkClick={onLinkClick} allowed={allowed} />}
        {nav.filter((n) => allowed(n.key)).map((n) => (
          <Fragment key={n.href}>
            <NavLink item={n} active={isActive(n.href)} onClick={onLinkClick} badge={n.key === "messages" ? unreadTotal : undefined} />
            {/* «P&L» group goes right after «Задачі» */}
            {/* after «Задачі» — «Облік» */}
            {n.key === "tasks" && <PnlGroup path={path} onLinkClick={onLinkClick} allowed={allowed} />}
          </Fragment>
        ))}
      </nav>

      {/* Settings + who is signed in + logout */}
      <div style={{ padding: "12px 10px 16px", borderTop: "1px solid rgba(255,255,255,0.05)", marginTop: "auto" }}>
        {allowed("settings") && <NavLink item={settingsItem} active={isActive(settingsItem.href)} onClick={onLinkClick} />}
        {/* phones: the NBU rate is not in the header (no room) — it lives here */}
        {onLinkClick && <div className="sm:hidden" style={{ padding: "6px 2px 4px" }}><FxRate className="flex" /></div>}
        {access && (
          <div style={{ padding: "8px 12px 4px", fontSize: 11, color: "var(--text-dim)", lineHeight: 1.35 }}>
            <div style={{ color: "var(--text-muted)", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{access.name}</div>
            <div>{access.roleName}</div>
          </div>
        )}
        <button
          onClick={() => signOut({ callbackUrl: "/login" })}
          style={{
            display: "flex", alignItems: "center", gap: 12,
            padding: "10px 12px", width: "100%", borderRadius: 12,
            fontSize: 14, fontWeight: 500, background: "none", border: "none",
            color: "var(--text-muted)", cursor: "pointer", transition: "all 0.15s",
          }}
          onMouseEnter={(e) => { e.currentTarget.style.color = "var(--danger)"; e.currentTarget.style.background = "rgba(248,113,113,0.06)"; }}
          onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-muted)"; e.currentTarget.style.background = "none"; }}
        >
          <LogOut size={15} />
          Вийти
        </button>
      </div>
    </>
  );
}

// ── desktop: collapse controls, icon rail, hidden + edge peek ──

const ctrlBtn: React.CSSProperties = {
  width: 28, height: 28, borderRadius: 8, background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.06)",
  color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.15s",
};
// one text on the server and in the browser (no hydration mismatch)
const KEY_HINT = "⌘ або Ctrl + \\";

function CtrlButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} style={ctrlBtn} className="sidebar-ctrl">
      {children}
    </button>
  );
}

// Icons only (64 px): the same pages as the full menu; a group («Дашборд», «Облік») opens its first page.
function RailNav({ setMode }: { setMode: (m: SidebarMode) => void }) {
  const path = usePathname();
  const { access, loaded } = useAccess();
  const { settings } = useCrmSettings();
  const allowed = (key: PageKey) => loaded && canPage(access, key) && !settings.hiddenPages.includes(key);
  const dash = DASH_TABS.filter((t) => allowed(t.page));
  const pnl = PNL_SECTIONS.filter((s) => allowed(s.page));
  const inDash = dash.some((t) => path === t.href || (t.href === "/ads" && path.startsWith("/ads/")));
  const inPnl = PNL_SECTIONS.some((s) => path === s.href || path.startsWith(`${s.href}/`));
  type Item = { href: string; label: string; icon: typeof LayoutDashboard; active: boolean };
  const items: Item[] = [
    ...(dash.length ? [{ href: dash[0].href, label: "Дашборд", icon: LayoutDashboard, active: inDash }] : []),
    ...nav.filter((n) => allowed(n.key)).flatMap((n): Item[] => [
      { href: n.href, label: n.label, icon: n.icon, active: path.startsWith(n.href) },
      ...(n.key === "tasks" && pnl.length ? [{ href: pnl[0].href, label: "Облік", icon: Wallet, active: inPnl }] : []),
    ]),
  ];
  const link = (it: Item) => {
    const Icon = it.icon;
    return (
      <Link key={it.href + it.label} href={it.href} aria-label={it.label} title={it.label} className="sidebar-rail-link"
        style={{
          display: "flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 12, margin: "0 auto 4px",
          transition: "all 0.15s", ...(it.active ? { background: "var(--accent)", color: "#000", boxShadow: "0 0 16px var(--accent-glow)" } : { color: "var(--text-muted)" }),
        }}>
        <Icon size={16} />
      </Link>
    );
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", alignItems: "stretch" }}>
      <div style={{ padding: "20px 0 12px", display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
        <Image src="/logo.svg" alt="AlphaCRM" width={30} height={30} />
        <CtrlButton label={`Розгорнути меню (${KEY_HINT})`} onClick={() => setMode("full")}><PanelLeftOpen size={14} /></CtrlButton>
        <CtrlButton label="Сховати меню повністю" onClick={() => setMode("hidden")}><ArrowLeftToLine size={14} /></CtrlButton>
      </div>
      <nav aria-label="Меню" style={{ flex: 1, overflowY: "auto", paddingTop: 4 }}>{items.map(link)}</nav>
      <div style={{ padding: "10px 0 16px", borderTop: "1px solid rgba(255,255,255,0.05)" }}>
        {allowed("settings") && link({ href: settingsItem.href, label: settingsItem.label, icon: Settings, active: path.startsWith(settingsItem.href) })}
        <button type="button" onClick={() => signOut({ callbackUrl: "/login" })} aria-label="Вийти" title="Вийти" className="sidebar-rail-link"
          style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, borderRadius: 12, margin: "0 auto", background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer" }}>
          <LogOut size={15} />
        </button>
      </div>
    </div>
  );
}

export default function Sidebar() {
  const { isOpen, close } = useMobileMenu();
  const { mode, peek, setMode, setPeek, init, shortcut } = useSidebarMode();
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { init(); }, [init]);
  // Cmd/Ctrl + \ — collapse / expand (any keyboard layout: by the physical key)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.code === "Backslash" || e.key === "\\")) { e.preventDefault(); shortcut(); }
      if (e.key === "Escape" && useSidebarMode.getState().peek) setPeek(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [shortcut, setPeek]);

  const openPeek = () => { if (leaveTimer.current) clearTimeout(leaveTimer.current); setPeek(true); };
  const closePeek = () => { if (leaveTimer.current) clearTimeout(leaveTimer.current); leaveTimer.current = setTimeout(() => setPeek(false), 250); };

  return (
    <>
      {/* Desktop sidebar — CSS class показує лише на lg+; ширина й зсув контенту — від html[data-sidebar] (globals.css) */}
      <aside
        className={`sidebar-desktop${mode === "hidden" && peek ? " sidebar-peek" : ""}`}
        style={glassStyle}
        aria-label="Бічне меню"
        onMouseEnter={mode === "hidden" ? openPeek : undefined}
        onMouseLeave={mode === "hidden" ? closePeek : undefined}
        onFocus={mode === "hidden" ? openPeek : undefined}
        onBlur={mode === "hidden" ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) closePeek(); } : undefined}
      >
        {mode === "rail" ? <RailNav setMode={setMode} /> : (
          <NavContent controls={mode === "hidden"
            ? <CtrlButton label={`Закріпити меню (${KEY_HINT})`} onClick={() => setMode("full")}><Pin size={13} /></CtrlButton>
            : <CtrlButton label={`Згорнути меню (${KEY_HINT})`} onClick={() => setMode("rail")}><PanelLeftClose size={14} /></CtrlButton>} />
        )}
      </aside>

      {/* hidden: the left edge — hover or keyboard focus slides the menu in */}
      {mode === "hidden" && (
        <button type="button" className="sidebar-edge" aria-label={`Показати меню (${KEY_HINT})`} title="Меню"
          onMouseEnter={openPeek} onFocus={openPeek} onClick={openPeek} />
      )}

      {/* Mobile overlay — CSS class показує лише на mobile */}
      {isOpen && (
        <div
          className="sidebar-overlay"
          onClick={close}
          aria-hidden="true"
        />
      )}

      {/* Mobile drawer — CSS class ховає на desktop, JS керує transform */}
      <aside
        className="sidebar-mobile-drawer"
        style={{
          ...glassStyle,
          transform: isOpen ? "translateX(0)" : "translateX(-100%)",
        }}
      >
        {/* Close button */}
        <button
          onClick={close}
          style={{
            position: "absolute", top: 16, right: 16,
            width: 28, height: 28, borderRadius: 8,
            background: "rgba(255,255,255,0.06)", border: "none",
            color: "var(--text-muted)", cursor: "pointer",
            display: "flex", alignItems: "center", justifyContent: "center",
          }}
        >
          <X size={16} />
        </button>

        <NavContent onLinkClick={close} />
      </aside>
    </>
  );
}
