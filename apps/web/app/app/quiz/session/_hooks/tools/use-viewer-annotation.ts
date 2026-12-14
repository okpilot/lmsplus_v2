'use client'

import { type KeyboardEvent, type RefObject, useRef } from 'react'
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
  const { draw, ink, figures, addMark, undoMarks, redoMarks, clearMarks, setDraw, setInk } = tools
  const draftRef = useRef<DraftApi>(null)
  const drawHandlers = useDrawPointer({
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
    marks,
    draftRef,
    drawHandlers,
    onKeyDown,
    bar: {
      ink,
      onInk: setInk,
      canUndo: marks.length > 0,
      canRedo: (fig?.redo.length ?? 0) > 0,
      canClear: marks.length > 0 || (fig?.redo.length ?? 0) > 0,
      onUndo,
      onRedo,
      onClear: () => clearMarks(questionId),
    },
  }
}
