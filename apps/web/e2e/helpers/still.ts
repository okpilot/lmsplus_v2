import { isDeepStrictEqual } from 'node:util'
import { expect, type Locator, type Page, test } from '@playwright/test'

/** A visible part of a page. `left` and `top` are its place in the window: what a person sees. */
export type Part = { key: string; left: number; top: number }

const PARTS =
  'h1, h2, th, button, a, input:not([aria-hidden="true"]), [role="tab"], [role="switch"], [role="checkbox"], [role="combobox"]'
const OPEN_LAYERS = '[role="dialog"], [role="alertdialog"], [role="listbox"]'

/** Lists each part that is in both reads and moved more than 2 pixels, with the distance. */
export function movedParts(before: Part[], after: Part[]): string[] {
  const places = new Map(after.map((part) => [part.key, part]))
  return before.flatMap(({ key, left, top }) => {
    const now = places.get(key)
    if (!now) return []
    const right = now.left - left
    const down = now.top - top
    if (Math.abs(right) <= 2 && Math.abs(down) <= 2) return []
    return [`${key}: ${right.toFixed(1)} px right, ${down.toFixed(1)} px down`]
  })
}

function readParts(page: Page, skip: string): Promise<Part[]> {
  return page.evaluate(
    ({ parts, skip }) => {
      const seen = new Map<string, number>()
      return [...document.querySelectorAll<HTMLElement>(parts)].flatMap((el) => {
        const { left, top, width } = el.getBoundingClientRect()
        if (width === 0 || !el.checkVisibility() || el.closest(skip)) return []
        const kind = el.getAttribute('role') ?? el.tagName.toLowerCase()
        const label = el.getAttribute('aria-label') ?? el.textContent.trim()
        const name = `${kind} "${label || el.getAttribute('placeholder') || ''}"`
        const count = (seen.get(name) ?? 0) + 1
        seen.set(name, count)
        return [{ key: `${name} ${count}`, left, top }]
      })
    },
    { parts: PARTS, skip },
  )
}

/** Reads the places when two reads in a row, 100 ms apart, are equal and hold a part. */
async function settledParts(page: Page, skip: string): Promise<Part[]> {
  let last: Part[] = []
  await expect
    .poll(
      async () => {
        const previous = last
        last = await readParts(page, skip)
        return last.length > 0 && isDeepStrictEqual(previous, last)
      },
      { message: 'the page shows parts and stands still', intervals: [100] },
    )
    .toBe(true)
  return last
}

type Options = {
  /** Ends with an assertion on its effect: without it the second read can come before the change. */
  press: () => Promise<void>
  /** CSS selector of the area that the press changes. */
  ignore?: string
  /** A known jump: its open issue and what moves. The test goes red when the jump is repaired. */
  known?: string
}

/** Fails when `press` moves a part of the page. Parts in an open dialog or list do not count. */
export async function expectNothingMoves(page: Page, target: Locator, options: Options) {
  const skip = [OPEN_LAYERS, options.ignore].filter(Boolean).join(', ')
  await target.scrollIntoViewIfNeeded()
  const before = await settledParts(page, skip)
  await options.press()
  const after = await settledParts(page, skip)
  // Only here: a press that breaks for another reason stays a real failure.
  if (options.known) test.fail(true, options.known)
  expect(movedParts(before, after)).toEqual([])
}
