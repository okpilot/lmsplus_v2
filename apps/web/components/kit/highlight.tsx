import type { ReactNode } from 'react'

/** Marks the part of a text that matches a search. */
export function Highlight({ children }: Readonly<{ children: ReactNode }>) {
  return <mark className="rounded-inner bg-highlight text-foreground">{children}</mark>
}
