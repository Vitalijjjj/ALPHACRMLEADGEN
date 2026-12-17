// Desktop sidebar mode (like Arc): «full» (208 px) · «rail» (icons only, 64 px) · «hidden» (slides in when the pointer
// reaches the left edge or the edge tab gets focus). Kept in this browser (localStorage); phones keep the drawer as before.
// The mode lives on <html data-sidebar="…"> so CSS (globals.css) sizes the sidebar and the content — set before the first
// paint by SIDEBAR_BOOT (no jump on load).
import { create } from "zustand";

export const SIDEBAR_MODES = ["full", "rail", "hidden"] as const;
export type SidebarMode = (typeof SIDEBAR_MODES)[number];
export const SIDEBAR_KEY = "sidebar-mode";
export const SIDEBAR_LAST_KEY = "sidebar-last-collapsed"; // which collapsed mode Ctrl+\ returns to

export const asMode = (v: unknown): SidebarMode => (SIDEBAR_MODES as readonly string[]).includes(v as string) ? (v as SidebarMode) : "full";

/** Ctrl/Cmd + \ : full ↔ the last collapsed mode (rail by default) */
export const nextOnShortcut = (mode: SidebarMode, lastCollapsed: SidebarMode): SidebarMode => (mode === "full" ? (lastCollapsed === "hidden" ? "hidden" : "rail") : "full");

/** inline <script> for the layout: applies the stored mode before the page paints */
export const SIDEBAR_BOOT = `try{var m=localStorage.getItem(${JSON.stringify(SIDEBAR_KEY)});if(m==="rail"||m==="hidden")document.documentElement.dataset.sidebar=m}catch(e){}`;

type State = { mode: SidebarMode; peek: boolean; setMode: (m: SidebarMode) => void; setPeek: (p: boolean) => void; init: () => void; shortcut: () => void };

const apply = (m: SidebarMode) => {
  if (typeof document === "undefined") return;
  if (m === "full") delete document.documentElement.dataset.sidebar;
  else document.documentElement.dataset.sidebar = m;
};

export const useSidebarMode = create<State>((set, get) => ({
  mode: "full",
  peek: false,
  init: () => {
    let m: SidebarMode = "full";
    try { m = asMode(localStorage.getItem(SIDEBAR_KEY)); } catch {}
    apply(m);
    set({ mode: m });
  },
  setMode: (m) => {
    try {
      localStorage.setItem(SIDEBAR_KEY, m);
      if (m !== "full") localStorage.setItem(SIDEBAR_LAST_KEY, m);
    } catch {}
    apply(m);
    set({ mode: m, peek: false });
  },
  setPeek: (p) => set({ peek: p }),
  shortcut: () => {
    let last: SidebarMode = "rail";
    try { last = asMode(localStorage.getItem(SIDEBAR_LAST_KEY) ?? "rail"); } catch {}
    get().setMode(nextOnShortcut(get().mode, last));
  },
}));
