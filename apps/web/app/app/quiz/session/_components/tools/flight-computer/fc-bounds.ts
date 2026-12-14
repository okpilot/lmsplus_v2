import { FC_CHROME_FALLBACK } from '@/lib/quiz-tools/flight-computer/fc-view'

export const FC_MARGIN = 8

export type Box = { l: number; t: number; w: number; h: number }

/** The viewer's dialog when the window sits inside it and has a layout box, else the viewport. */
export function boundsOf(root: HTMLElement): Box {
  const r = root.parentElement?.closest('[role="dialog"]')?.getBoundingClientRect()
  return r && r.width > 0 && r.height > 0
    ? { l: r.left, t: r.top, w: r.width, h: r.height }
    : { l: 0, t: 0, w: window.innerWidth, h: window.innerHeight }
}

/** Window height minus the face; the fallback when the window has no layout box. */
export function chromeOf(root: HTMLElement, face: number): number {
  const chrome = root.getBoundingClientRect().height - face
  return chrome > 0 ? chrome : FC_CHROME_FALLBACK
}
