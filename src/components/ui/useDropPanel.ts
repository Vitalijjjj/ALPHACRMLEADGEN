import { useLayoutEffect, useState, type RefObject } from "react";

const MIN_HEIGHT = 260;

/**
 * Position of a fixed panel dropped under `anchor`. The height follows the VISIBLE viewport
 * (on a phone: minus the browser bars and the keyboard), so the panel's bottom buttons stay reachable.
 */
export function useDropPanel(anchor: RefObject<HTMLElement | null>, open: boolean, maxWidth: number) {
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const vv = window.visualViewport;
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.min(Math.max(r.width, 320), maxWidth, window.innerWidth - 16);
      const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
      // not enough room under the field (keyboard up, field low on the screen) → slide up over it
      const top = Math.max(8, Math.min(r.bottom + 6, bottom - MIN_HEIGHT - 8));
      setPos({ top, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), width, maxHeight: bottom - top - 8 });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    vv?.addEventListener("resize", place);
    vv?.addEventListener("scroll", place);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      vv?.removeEventListener("resize", place);
      vv?.removeEventListener("scroll", place);
    };
  }, [anchor, open, maxWidth]);
  return pos;
}
