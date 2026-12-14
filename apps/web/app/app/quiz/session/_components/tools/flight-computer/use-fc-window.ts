'use client'

import { useCallback, useRef, useState } from 'react'
import {
  FC_FIT,
  FC_ZOOM_STEP,
  type FcView,
  zoomView,
} from '@/lib/quiz-tools/flight-computer/fc-view'
import type { QuizTools } from '../../../_hooks/tools/use-quiz-tools'
import type { FcMode } from './fc-pointer-types'
import { useFcActions } from './use-fc-actions'
import { useFcFit } from './use-fc-fit'
import { useFcPointer } from './use-fc-pointer'
import { useFcResize } from './use-fc-resize'
import { useFcWheel } from './use-fc-wheel'

/** Zoom button steps about the face centre. */
function useFcZoom(act: ReturnType<typeof useFcActions>, view: FcView, size: number) {
  return useCallback(
    (dir: 'in' | 'out' | 'fit') => {
      const centre = { x: size / 2, y: size / 2 }
      const z = dir === 'in' ? view.z * FC_ZOOM_STEP : view.z / FC_ZOOM_STEP
      act.view(dir === 'fit' ? FC_FIT : zoomView(view, z, centre, size))
    },
    [act, size, view],
  )
}

/** Everything the flight computer window needs: refs, gestures, zoom steps and the tool mode. */
export function useFcWindow(tools: QuizTools) {
  const fc = tools.flightComputer
  const { view } = fc
  const act = useFcActions(tools)
  const [mode, setMode] = useState<FcMode>('off')
  const refs = {
    root: useRef<HTMLDivElement>(null),
    clip: useRef<HTMLDivElement>(null),
    box: useRef<HTMLDivElement>(null),
    face: useRef<HTMLDivElement>(null),
  }
  const { fit: size, range } = useFcFit(refs.root, fc.size)
  const pencil = fc.pencil[fc.side]
  const marks = [...fc.pencil.wind.marks, ...fc.pencil.calculator.marks]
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
    range,
    pos: tools.flightComputerPos,
    onCommit: act.resize,
  })
  useFcWheel({ clip: refs.clip, view, size, onView: act.view })

  const zoom = useFcZoom(act, view, size)
  return {
    fc,
    size,
    range,
    pencil,
    marks,
    act,
    mode,
    setMode,
    effective,
    refs,
    pointer,
    resize,
    zoom,
  }
}
