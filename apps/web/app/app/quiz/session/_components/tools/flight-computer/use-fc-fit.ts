'use client'

import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import {
  FC_SIZE_DEFAULT,
  FC_SIZE_MAX,
  faceRange,
  maxFaceSize,
} from '@/lib/quiz-tools/flight-computer/fc-view'
import { boundsOf, chromeOf, FC_MARGIN } from './fc-bounds'

/**
 * Rendered face size: the stored size, cut to what the viewer (or the window) can hold.
 * Re-measured on mount and on window resize; the stored size is never rewritten.
 */
export function useFcFit(root: RefObject<HTMLElement | null>, stored: number | undefined) {
  const [limit, setLimit] = useState(FC_SIZE_MAX)
  const fit = Math.min(stored ?? FC_SIZE_DEFAULT, limit)
  const rendered = useRef(fit)
  useLayoutEffect(() => {
    rendered.current = fit
  })
  useLayoutEffect(() => {
    const measure = () => {
      const el = root.current
      if (!el) return
      const box = boundsOf(el)
      setLimit(maxFaceSize(box, chromeOf(el, rendered.current), FC_MARGIN))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [root])
  return { fit, range: faceRange(limit) }
}
