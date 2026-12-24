'use client'

import { useCallback, useRef, useState } from 'react'

const INCOMPLETE_DATE =
  'The date of birth is not complete. Fill in day, month and year, or clear the field.'

/** Finds a partly typed date. The browser reports it as an empty value with `badInput`. */
export function useCompleteDate() {
  const ref = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)

  /** False for a partly typed date: shows the text at the field and moves the focus there. */
  function check(): boolean {
    const incomplete = ref.current?.validity.badInput === true
    setError(incomplete ? INCOMPLETE_DATE : null)
    if (incomplete) ref.current?.focus()
    return !incomplete
  }

  const clear = useCallback(() => setError(null), [])

  return { input: { ref, error }, check, clear }
}
