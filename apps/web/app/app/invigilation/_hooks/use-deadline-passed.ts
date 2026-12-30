import { useServerTimeReached } from '@/lib/server-clock'

/**
 * True once the clock of the server reaches `deadlineMs`; a null deadline counts as passed.
 * False before the first answer of the server: the database refuses a late extension.
 */
export function useDeadlinePassed(deadlineMs: number | null): boolean {
  const reached = useServerTimeReached(deadlineMs)
  return deadlineMs === null || reached
}
