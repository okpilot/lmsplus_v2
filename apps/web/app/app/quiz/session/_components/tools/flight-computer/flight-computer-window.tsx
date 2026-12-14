'use client'

import type { CSSProperties } from 'react'
import { FC_PAD, viewTransform } from '@/lib/quiz-tools/flight-computer/fc-view'
import type { QuizTools } from '../../../_hooks/tools/use-quiz-tools'
import { ToolWindow } from '../tool-window'
import { FcResizeGrip } from './fc-resize-grip'
import { FlightComputerControls } from './flight-computer-controls'
import { FlightComputerFace } from './flight-computer-face'
import { useFcWindow } from './use-fc-window'

/** The flight computer as a non-modal floating window (computer and tablet only). */
export function FlightComputerWindow({ tools }: Readonly<{ tools: QuizTools }>) {
  const w = useFcWindow(tools)
  const { fc, size, act, refs, pencil } = w
  const { view } = fc
  return (
    <ToolWindow
      toolId="flightComputer"
      titleId="quiz-flight-computer-title"
      title="Flight computer"
      pos={tools.flightComputerPos}
      onMove={tools.moveFlightComputer}
      onClose={tools.closeFlightComputer}
      focusOnMount={() => tools.consumeFocusOnMount('flightComputer')}
      stack={tools.stackRank('flightComputer')}
      onFront={() => tools.focusTool('flightComputer')}
      rootRef={refs.root}
      dataAttrs={{ 'data-size': fc.size ?? size }}
      className="sm:max-h-none"
      style={
        { '--fc-size': `${size}px`, width: `calc(var(--fc-size) + ${FC_PAD}px)` } as CSSProperties
      }
    >
      <div className="flex flex-col items-center gap-2 p-2">
        <div
          ref={refs.clip}
          data-testid="fc-clip"
          data-zoom={view.z}
          data-fx={view.fx}
          data-fy={view.fy}
          className="relative shrink-0 touch-none overflow-hidden overscroll-contain"
          style={{ width: 'var(--fc-size)', height: 'var(--fc-size)' }}
          {...w.pointer.clipHandlers}
        >
          <div ref={refs.box} style={{ transformOrigin: '0 0', transform: viewTransform(view) }}>
            <FlightComputerFace
              faceRef={refs.face}
              side={fc.side}
              size={size}
              zoom={view.z}
              rotations={fc.rotations}
              marks={w.marks}
              mode={w.effective}
              handlers={w.pointer.faceHandlers}
            />
          </div>
        </div>
        <FlightComputerControls
          zoom={view.z}
          mode={w.effective}
          side={fc.side}
          canUndo={pencil.past.length > 0}
          canRedo={pencil.future.length > 0}
          canClear={pencil.marks.length > 0}
          onMode={w.setMode}
          onZoom={w.zoom}
          onUndo={act.undo}
          onRedo={act.redo}
          onClear={act.clear}
          onSide={act.side}
        />
      </div>
      <FcResizeGrip handlers={w.resize} size={size} range={w.range} />
    </ToolWindow>
  )
}
