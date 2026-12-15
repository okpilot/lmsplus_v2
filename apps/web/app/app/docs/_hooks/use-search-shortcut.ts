'use client'

import { useEffect } from 'react'

/** Calls `onShortcut` on Ctrl+K or Cmd+K. */
export function useSearchShortcut(onShortcut: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey)) return
      event.preventDefault()
      onShortcut()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onShortcut])
}
