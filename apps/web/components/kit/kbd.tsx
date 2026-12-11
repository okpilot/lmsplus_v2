import type { ReactNode } from 'react'

/** The grey chip surface that keys and inline code share. */
export const KEY_SURFACE = 'rounded-inner bg-muted px-1.5 py-0.5 text-chip'

export function Kbd({ children }: Readonly<{ children: ReactNode }>) {
  return <kbd className={`${KEY_SURFACE} border-b-emphasis border-border`}>{children}</kbd>
}
