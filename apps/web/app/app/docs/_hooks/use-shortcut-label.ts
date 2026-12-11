'use client'

import { useSyncExternalStore } from 'react'

const subscribe = () => () => {}
const isMac = () => /Mac|iPhone|iPad/.test(navigator.userAgent)

/** The label of the search shortcut: "⌘ K" on Apple devices, "Ctrl K" elsewhere and on the server. */
export function useShortcutLabel(): string {
  const mac = useSyncExternalStore(subscribe, isMac, () => false)
  return mac ? '⌘ K' : 'Ctrl K'
}
