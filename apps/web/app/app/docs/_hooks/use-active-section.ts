'use client'

import { useEffect, useState } from 'react'
import { pickActiveSection } from '../_utils/active-section'

function readActive(ids: string[]): string | undefined {
  const elements = ids.flatMap((id) => document.getElementById(id) ?? [])
  const first = elements[0]
  if (!first) return undefined
  const root = document.documentElement
  return pickActiveSection({
    sections: elements.map((el) => ({ id: el.id, top: el.getBoundingClientRect().top })),
    // The anchor offset of the sections (`scroll-mt-(--docs-anchor-offset)`), read from CSS.
    offset: Number.parseFloat(getComputedStyle(first).scrollMarginTop) || 0,
    atBottom: window.scrollY > 0 && window.innerHeight + window.scrollY >= root.scrollHeight - 1,
  })
}

/** The id of the section being read; syncs with the scroll position. */
export function useActiveSection(ids: string[]): string | undefined {
  const key = ids.join('|')
  const [active, setActive] = useState<string>()

  useEffect(() => {
    const order = key.split('|')
    const update = () => setActive(readActive(order))
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [key])

  return active && ids.includes(active) ? active : ids[0]
}
