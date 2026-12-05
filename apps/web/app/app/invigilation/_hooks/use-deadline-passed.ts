import { useEffect, useState } from 'react'

/** True once `Date.now()` reaches `deadlineMs`; a null deadline counts as passed. */
export function useDeadlinePassed(deadlineMs: number | null): boolean {
  const [passed, setPassed] = useState(false)
  useEffect(() => {
    if (deadlineMs === null || Date.now() >= deadlineMs) {
      setPassed(true)
      return
    }
    setPassed(false)
    const id = setTimeout(() => setPassed(true), Math.max(0, deadlineMs - Date.now()))
    return () => clearTimeout(id)
  }, [deadlineMs])
  return passed
}
