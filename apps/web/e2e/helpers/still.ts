import { isDeepStrictEqual } from 'node:util'
import { expect, type Locator, type Page, test } from '@playwright/test'

/** A visible part of a page. `left` and `top` are its place in the window: what a person sees. */
export type Part = { key: string; left: number; top: number }
type ReadPart = Part & { known: boolean }
/** The issue of a known jump, and a CSS selector of the parts that it moves. */
type Known = { issue: string; area: string }
type Areas = { skip: string; known?: string }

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

function readParts(page: Page, areas: Areas): Promise<ReadPart[]> {
  return page.evaluate(
    ({ parts, skip, known }) => {
      const seen = new Map<string, number>()
      return [...document.querySelectorAll<HTMLElement>(parts)].flatMap((el) => {
        const { left, top, width } = el.getBoundingClientRect()
        if (width === 0 || !el.checkVisibility() || el.closest(skip)) return []
        const kind = el.getAttribute('role') ?? el.tagName.toLowerCase()
        const label = el.getAttribute('aria-label') ?? el.textContent.trim()
        const name = `${kind} "${label || el.getAttribute('placeholder') || ''}"`
        const count = (seen.get(name) ?? 0) + 1
        seen.set(name, count)
        const inKnown = known !== undefined && el.closest(known) !== null
        return [{ key: `${name} ${count}`, left, top, known: inKnown }]
      })
    },
    { parts: PARTS, ...areas },
  )
}

/** Reads the places when two reads in a row, 100 ms apart, are equal and hold a part. */
async function settledParts(page: Page, areas: Areas): Promise<ReadPart[]> {
  let last: ReadPart[] = []
  await expect
    .poll(
      async () => {
        const previous = last
        last = await readParts(page, areas)
        return last.length > 0 && isDeepStrictEqual(previous, last)
      },
      { message: 'the page shows parts and stands still', intervals: [100] },
    )
    .toBe(true)
  return last
}

type Options = {
  /**
   * Runs again until it succeeds: a click before React answers is lost. So it is safe to repeat, and
   * it ends with an assertion on its effect that has a short timeout.
   */
  press: () => Promise<void>
  /** CSS selector of the area that the press changes. */
  ignore?: string
  /** The test goes red when a part outside `area` moves, and when no part inside it moves. */
  known?: Known
}

/** Fails when `press` moves a part of the page. Parts in an open dialog or list do not count. */
export async function expectNothingMoves(page: Page, target: Locator, options: Options) {
  const { press, ignore, known } = options
  const areas = { skip: [OPEN_LAYERS, ignore].filter(Boolean).join(', '), known: known?.area }
  await target.scrollIntoViewIfNeeded()
  const before = await settledParts(page, areas)
  await expect(press).toPass({ timeout: 10_000 })
  const after = await settledParts(page, areas)
  const moved = (inKnown: boolean) =>
    movedParts(
      before.filter((part) => part.known === inKnown),
      after,
    )
  expect(moved(false)).toEqual([])
  if (!known) return
  // Only here: a broken press or a new jump stays a real failure.
  test.fail(true, known.issue)
  expect(moved(true)).toEqual([])
}
