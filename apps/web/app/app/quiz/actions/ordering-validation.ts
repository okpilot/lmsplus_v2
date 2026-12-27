export const MIN_ORDER_ITEMS = 2

export const MAX_ORDER_ITEMS = 50

/** Checks only that the ids are distinct, not that the list is complete. */
export function isUniquePermutation(ids: string[]): boolean {
  return new Set(ids).size === ids.length
}
