'use client'

import { type Dispatch, useState } from 'react'
import { Button } from '@/components/ui/button'
import type {
  CalculatorAction,
  CalculatorState,
} from '@/lib/quiz-tools/calculator/calculator-state'
import { cn } from '@/lib/utils'
import { CalculatorDisplay } from './calculator-display'
import { CALCULATOR_LAYOUT, type Cell, KEYS, type KeyCmd, type KeyKind } from './calculator-keys'

const KIND_STYLE: Record<
  KeyKind,
  { variant: 'outline' | 'secondary' | 'ghost' | 'default' | 'toggle'; className?: string }
> = {
  digit: { variant: 'outline', className: 'text-label-strong' },
  operator: { variant: 'secondary', className: 'text-label-strong' },
  function: { variant: 'ghost', className: 'bg-muted text-caption-strong' },
  control: { variant: 'ghost', className: 'bg-muted text-caption-strong' },
  toggle: { variant: 'toggle', className: 'bg-muted text-caption-strong' },
  equals: { variant: 'default', className: 'text-label-strong' },
}

type CalcKeyProps = {
  cell: Cell
  shift: boolean
  state: CalculatorState
  onPress: (cmd: KeyCmd) => void
}

function CalcKey({ cell, shift, state, onPress }: Readonly<CalcKeyProps>) {
  const def = KEYS[cell.id]
  if (!def) return null
  const second = shift ? def.shift : undefined
  const style = KIND_STYLE[def.kind]
  const pressed =
    def.id === 'shift' ? shift : def.id === 'dms' ? state.resultFormat === 'dms' : undefined
  return (
    <Button
      type="button"
      data-calc-key=""
      variant={style.variant}
      aria-label={second?.aria ?? def.aria}
      aria-pressed={pressed}
      style={
        cell.span
          ? { gridColumn: `span ${cell.span[0]}`, gridRow: `span ${cell.span[1]}` }
          : undefined
      }
      className={cn('h-full min-h-0 w-full min-w-0 px-0', style.className)}
      onClick={() => onPress(second?.cmd ?? def.cmd)}
    >
      <span className="flex flex-col items-center leading-none">
        {def.shift && (
          <span
            className={cn(
              'mb-0.5 text-micro',
              shift ? 'text-primary-text' : 'text-muted-foreground',
            )}
          >
            {def.shift.label}
          </span>
        )}
        <span>{def.id === 'angle' ? state.angle : def.label}</span>
      </span>
    </Button>
  )
}

/**
 * Display plus keypad. Input state is owned by the caller so it survives question changes.
 * SHIFT stays on until the calculator state changes, so any key, typed or clicked, ends it.
 */
export function CalculatorPanel({
  state,
  dispatch,
}: Readonly<{ state: CalculatorState; dispatch: Dispatch<CalculatorAction> }>) {
  const [shiftBase, setShiftBase] = useState<CalculatorState | null>(null)
  const shift = shiftBase === state

  const press = (cmd: KeyCmd) => {
    if (cmd.type === 'shift') {
      setShiftBase(shift ? null : state)
      return
    }
    dispatch(
      cmd.type === 'angle'
        ? { type: 'setAngle', angle: state.angle === 'DEG' ? 'RAD' : 'DEG' }
        : cmd,
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <CalculatorDisplay state={state} shift={shift} />
      <div
        data-testid="calculator-keypad"
        className="grid min-h-0 flex-1 grid-cols-5 gap-1.5 p-2 max-sm:auto-rows-fr sm:flex-none sm:auto-rows-(--control-h)"
      >
        {CALCULATOR_LAYOUT.map((cell) => (
          <CalcKey key={cell.id} cell={cell} shift={shift} state={state} onPress={press} />
        ))}
      </div>
    </div>
  )
}
