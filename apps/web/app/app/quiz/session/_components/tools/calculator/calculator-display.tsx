'use client'

import { useLayoutEffect, useRef } from 'react'
import type { CalculatorState } from '@/lib/quiz-tools/calculator/calculator-state'
import { cn } from '@/lib/utils'

function Indicator({ on, children }: Readonly<{ on: boolean; children: string }>) {
  return (
    <span className={cn('text-micro', on ? 'text-primary-text' : 'invisible')}>{children}</span>
  )
}

/** Casio layout: input top-left, result bottom-right; both lines keep one size and height in every state. */
export function CalculatorDisplay({
  state,
  shift = false,
}: Readonly<{ state: CalculatorState; shift?: boolean }>) {
  const showResult = state.status !== 'editing' && state.result !== null
  const inputLine = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll to the end whenever the input text changes
  useLayoutEffect(() => {
    const el = inputLine.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [state.input])
  const idleText = state.input === '' ? '0' : ''
  const resultText = showResult ? state.result : idleText
  return (
    <div className="mx-2 mt-2 flex flex-col gap-1 rounded-card bg-field-fill px-3 py-2 ring-surface ring-border">
      <div className="flex gap-3" aria-hidden>
        <Indicator on={shift}>SHIFT</Indicator>
        <Indicator on={state.memory !== 0}>M</Indicator>
        <Indicator on>{state.angle}</Indicator>
        <Indicator on={state.resultFormat === 'dms' && state.status === 'result'}>DMS</Indicator>
      </div>
      <div className="flex flex-col justify-end">
        <div
          ref={inputLine}
          data-testid="calculator-input"
          className="flex h-10 justify-start overflow-hidden text-heading text-foreground tabular-nums"
        >
          <span className="shrink-0 whitespace-nowrap">{state.input}</span>
        </div>
        <output
          data-testid="calculator-result"
          aria-live="polite"
          className={cn(
            'flex h-10 justify-end-safe overflow-hidden text-heading tabular-nums',
            state.status === 'error' ? 'text-destructive' : 'text-foreground',
          )}
        >
          <span className="shrink-0 whitespace-nowrap">{resultText}</span>
        </output>
      </div>
    </div>
  )
}
