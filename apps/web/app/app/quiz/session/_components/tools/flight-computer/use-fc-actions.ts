'use client'

import { useMemo } from 'react'
import type { Pt } from '@/lib/quiz-tools/figure-marks'
import type { FcView } from '@/lib/quiz-tools/flight-computer/fc-view'
import type { FcDisc, FcSide, NewPencilMark } from '@/lib/quiz-tools/tools-state'
import type { QuizTools } from '../../../_hooks/tools/use-quiz-tools'

/** Reducer actions of the flight computer, as stable callbacks. */
export function useFcActions(tools: Pick<QuizTools, 'dispatchTools' | 'moveFlightComputer'>) {
  const { dispatchTools: d, moveFlightComputer } = tools
  return useMemo(
    () => ({
      rotate: (disc: FcDisc, angle: number) => d({ type: 'fc/rotate', disc, angle }),
      mark: (mark: NewPencilMark) => d({ type: 'fc/pencil-add', mark }),
      view: (view: FcView) => d({ type: 'fc/view', view }),
      side: (side: FcSide) => d({ type: 'fc/side', side }),
      undo: () => d({ type: 'fc/undo' }),
      redo: () => d({ type: 'fc/redo' }),
      clear: () => d({ type: 'fc/pencil-clear' }),
      resize: (size: number, pos: Pt) => {
        d({ type: 'fc/size', size })
        moveFlightComputer(pos)
      },
    }),
    [d, moveFlightComputer],
  )
}
