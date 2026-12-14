'use client'

import { type KeyboardEvent, type RefObject, useRef, useState } from 'react'
import type { Mark } from '@/lib/quiz-tools/figure-marks'
import { type DraftApi, useDrawPointer } from './use-draw-pointer'
import type { QuizTools } from './use-quiz-tools'
import { viewerKeyHandler } from './viewer-key-handler'

const NO_MARKS: readonly Mark[] = []

/** Drawing on the figure of one question: stroke handlers, marks, keys and the bar props. */
export function useViewerAnnotation(a: {
  questionId: string
  tools: QuizTools
  surfaceRef: RefObject<HTMLElement | null>
}) {
  const { questionId, tools, surfaceRef } = a
  const { draw, ink, figures, addMark, undoMarks, redoMarks, clearMarks, setInk } = tools
  const [liveText, setLiveText] = useState('')
  const setDraw = (on: boolean) => {
    tools.setDraw(on)
    setLiveText(on ? 'Drawing on' : 'Drawing off')
  }
  const draftRef = useRef<DraftApi>(null)
  const { handlers: drawHandlers, onAnyPointerDown } = useDrawPointer({
    drawing: draw,
    surfaceRef,
    draft: draftRef,
    ink,
    onCommit: (mark) => addMark(questionId, mark),
  })
  const fig = figures[questionId]
  const marks = fig?.marks ?? NO_MARKS
  const onUndo = () => undoMarks(questionId)
  const onRedo = () => redoMarks(questionId)
  const viewerKeys = viewerKeyHandler({ draw, setDraw, onUndo, onRedo })
  /** Zoom keys first, then Draw and undo keys. */
  const onKeyDown = (
    e: KeyboardEvent<HTMLElement>,
    zoomKeys: (e: KeyboardEvent<HTMLElement>) => void,
  ) => {
    zoomKeys(e)
    viewerKeys(e)
  }
  return {
    draw,
    setDraw,
    liveText,
    marks,
    draftRef,
    drawHandlers,
    onAnyPointerDown,
    onKeyDown,
    bar: {
      ink,
      onInk: setInk,
      canUndo: (fig?.past.length ?? 0) > 0,
      canRedo: (fig?.future.length ?? 0) > 0,
      canClear: marks.length > 0,
      onUndo,
      onRedo,
      onClear: () => clearMarks(questionId),
    },
  }
}
