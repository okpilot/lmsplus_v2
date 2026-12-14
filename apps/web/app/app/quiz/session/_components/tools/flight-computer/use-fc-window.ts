'use client'

import { useCallback, useRef, useState } from 'react'
import {
  FC_FIT,
  FC_SIZE_DEFAULT,
  FC_ZOOM_STEP,
  zoomView,
} from '@/lib/quiz-tools/flight-computer/fc-view'
import type { QuizTools } from '../../../_hooks/tools/use-quiz-tools'
import type { FcMode } from './fc-pointer-types'
import { useFcActions } from './use-fc-actions'
import { useFcPointer } from './use-fc-pointer'
import { useFcResize } from './use-fc-resize'
import { useFcWheel } from './use-fc-wheel'

/** Everything the flight computer window needs: refs, gestures, zoom steps and the tool mode. */
export function useFcWindow(tools: QuizTools) {
  const fc = tools.flightComputer
  const { view } = fc
  const size = fc.size ?? FC_SIZE_DEFAULT
  const act = useFcActions(tools)
  const [mode, setMode] = useState<FcMode>('off')
  const refs = {
    root: useRef<HTMLDivElement>(null),
    clip: useRef<HTMLDivElement>(null),
    box: useRef<HTMLDivElement>(null),
    face: useRef<HTMLDivElement>(null),
  }
  const panning = mode === 'pan' && view.z > 1
  const effective: FcMode = mode === 'pan' && !panning ? 'off' : mode

  const pointer = useFcPointer(
    {
      faceRef: refs.face,
      side: fc.side,
      rotations: fc.rotations,
      mode: effective,
      onRotate: act.rotate,
      onMark: act.mark,
    },
    { clipRef: refs.clip, boxRef: refs.box, view, enabled: panning, onView: act.view },
  )
  const resize = useFcResize({
    rootRef: refs.root,
    size,
    pos: tools.flightComputerPos,
    onCommit: act.resize,
  })
  useFcWheel({ clip: refs.clip, view, size, onView: act.view })

  const zoom = useCallback(
    (dir: 'in' | 'out' | 'fit') => {
      const centre = { x: size / 2, y: size / 2 }
      const z = dir === 'in' ? view.z * FC_ZOOM_STEP : view.z / FC_ZOOM_STEP
      act.view(dir === 'fit' ? FC_FIT : zoomView(view, z, centre, size))
    },
    [act, size, view],
  )
  return { fc, size, act, mode, setMode, effective, refs, pointer, resize, zoom }
}
