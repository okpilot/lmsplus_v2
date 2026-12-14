'use client'

import { useSyncExternalStore } from 'react'

const DESKTOP_QUERY = '(min-width: 40rem)'

function subscribe(onChange: () => void): () => void {
  const mq = window.matchMedia?.(DESKTOP_QUERY)
  mq?.addEventListener('change', onChange)
  return () => mq?.removeEventListener('change', onChange)
}

/** True from the `sm` breakpoint up. Without `matchMedia`, treated as desktop. */
function getSnapshot(): boolean {
  return window.matchMedia?.(DESKTOP_QUERY).matches ?? true
}

export function useIsDesktop(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => true)
}
