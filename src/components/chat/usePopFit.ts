'use client'

import { useLayoutEffect, useRef } from 'react'

/** Випадне вікно біля кнопки: якщо воно вилазить за край панелі чи екрана — зсуваємо, щоб було видно повністю. */
export function usePopFit<T extends HTMLElement>(open: boolean) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!open || !el) return
    const fit = () => {
      el.style.left = '0px'
      let left = 0, right = window.innerWidth
      for (let p = el.parentElement; p; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX
        if (o !== 'visible') { const r = p.getBoundingClientRect(); left = Math.max(left, r.left); right = Math.min(right, r.right) }
      }
      const r = el.getBoundingClientRect()
      let dx = Math.min(0, right - 8 - r.right)
      if (r.left + dx < left + 8) dx = left + 8 - r.left
      el.style.left = `${Math.round(dx)}px`
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [open])
  return ref
}
