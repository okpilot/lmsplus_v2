'use client'

import type { KeyboardEvent } from 'react'
import { isToolTarget, isTypingTarget } from '../quiz-key-actions'

type Options = {
  draw: boolean
  setDraw: (on: boolean) => void
  onUndo: () => void
  onRedo: () => void
}

/** `D` toggles Draw; Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z redoes. Ignored from tools and text fields. */
export function viewerKeyHandler(o: Options) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.nativeEvent.isComposing || isToolTarget(e.target) || isTypingTarget(e.target))
      return
    const key = e.key.toLowerCase()
    if (key === 'd' && !e.ctrlKey && !e.metaKey) {
      if (!e.repeat) o.setDraw(!o.draw)
    } else if (key === 'z' && (e.ctrlKey || e.metaKey)) {
      if (e.shiftKey) o.onRedo()
      else o.onUndo()
    } else {
      return
    }
    e.preventDefault()
  }
}
