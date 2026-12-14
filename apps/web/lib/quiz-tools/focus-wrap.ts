/** Where Tab or Shift+Tab must send focus to stay inside a modal window, or null to let the browser move it. */
export function wrapTarget(
  list: readonly HTMLElement[],
  current: Element | null | undefined,
  shift: boolean,
): HTMLElement | null {
  const first = list.at(0)
  const last = list.at(-1)
  if (!first || !last) return null
  if (!current || !list.some((el) => el === current)) return shift ? last : first
  if (shift && current === first) return last
  if (!shift && current === last) return first
  return null
}
