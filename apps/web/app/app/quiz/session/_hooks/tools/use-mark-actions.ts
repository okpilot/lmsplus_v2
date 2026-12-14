'use client'

import { type Dispatch, useCallback } from 'react'
import type { NewMark } from '@/lib/quiz-tools/figure-marks'
import type { InkState, ToolsAction } from '@/lib/quiz-tools/tools-state'

/** Draw switch, ink choice and per-question mark actions. */
export function useMarkActions(dispatch: Dispatch<ToolsAction>) {
  const setDraw = useCallback((on: boolean) => dispatch({ type: 'draw/set', on }), [dispatch])
  const setInk = useCallback(
    (ink: Partial<InkState>) => dispatch({ type: 'ink/set', ...ink }),
    [dispatch],
  )
  const addMark = useCallback(
    (questionId: string, mark: NewMark) => dispatch({ type: 'marks/add', questionId, mark }),
    [dispatch],
  )
  const undoMarks = useCallback(
    (questionId: string) => dispatch({ type: 'marks/undo', questionId }),
    [dispatch],
  )
  const redoMarks = useCallback(
    (questionId: string) => dispatch({ type: 'marks/redo', questionId }),
    [dispatch],
  )
  const clearMarks = useCallback(
    (questionId: string) => dispatch({ type: 'marks/clear', questionId }),
    [dispatch],
  )
  const eraseMarks = useCallback(
    (questionId: string, ids: readonly number[]) =>
      dispatch({ type: 'marks/erase', questionId, ids }),
    [dispatch],
  )
  return { setDraw, setInk, addMark, undoMarks, redoMarks, clearMarks, eraseMarks }
}
