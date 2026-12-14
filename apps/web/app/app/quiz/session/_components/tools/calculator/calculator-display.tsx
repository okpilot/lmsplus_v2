import type { CalculatorState } from '@/lib/quiz-tools/calculator/calculator-state'
import { isLongResult } from '@/lib/quiz-tools/calculator/format'
import { cn } from '@/lib/utils'

function Indicator({ on, children }: Readonly<{ on: boolean; children: string }>) {
  return (
    <span className={cn('text-micro', on ? 'text-primary-text' : 'invisible')}>{children}</span>
  )
}

/** Indicator row, input line and result line at fixed heights. */
export function CalculatorDisplay({
  state,
  shift = false,
}: Readonly<{ state: CalculatorState; shift?: boolean }>) {
  const showResult = state.status !== 'editing' && state.result !== null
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
        <div className="flex h-10 flex-col justify-end">
          <div
            data-testid="calculator-input"
            className={cn(
              'flex justify-end overflow-hidden tabular-nums',
              showResult
                ? 'h-6 text-body text-muted-foreground'
                : 'h-10 text-title text-foreground',
            )}
          >
            <span className="shrink-0 whitespace-nowrap">{state.input}</span>
          </div>
        </div>
        <output
          data-testid="calculator-result"
          aria-live="polite"
          className={cn(
            'flex h-10 justify-end overflow-hidden tabular-nums',
            isLongResult(resultText ?? '') ? 'text-heading' : 'text-title',
            state.status === 'error' ? 'text-destructive' : 'text-foreground',
          )}
        >
          <span className="shrink-0 whitespace-nowrap">{resultText}</span>
        </output>
      </div>
    </div>
  )
}
