'use client'

import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react'

type DockValue = {
  setHome: (el: HTMLDivElement | null) => void
  setWrapper: (el: HTMLDivElement | null) => void
  setSlot: (el: HTMLDivElement | null) => void
}

const DockContext = createContext<DockValue | null>(null)

/**
 * Holds the one answer control. `AnswerDock` renders it on the page; an `AnswerSlot` in the
 * figure card pulls the same DOM node into the card, so React state is never remounted.
 */
export function AnswerDockProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [home, setHome] = useState<HTMLDivElement | null>(null)
  const [wrapper, setWrapper] = useState<HTMLDivElement | null>(null)
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    if (!home || !wrapper) return
    const target = slot ?? home
    if (wrapper.parentNode !== target) target.appendChild(wrapper)
    return () => {
      home.appendChild(wrapper)
    }
  }, [home, wrapper, slot])

  const value = useMemo(() => ({ setHome, setWrapper, setSlot }), [])
  return <DockContext.Provider value={value}>{children}</DockContext.Provider>
}

/** Page side: the answer control renders here, and returns here when no slot is mounted. */
export function AnswerDock({ children }: Readonly<{ children: ReactNode }>) {
  const dock = useContext(DockContext)
  if (!dock) return children
  return (
    <div ref={dock.setHome}>
      <div ref={dock.setWrapper}>{children}</div>
    </div>
  )
}

/** Card side: the answer control moves into this node while it is mounted. */
export function AnswerSlot() {
  const dock = useContext(DockContext)
  return <div ref={dock?.setSlot} />
}
