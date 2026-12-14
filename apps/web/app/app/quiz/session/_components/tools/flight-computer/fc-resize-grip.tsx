import type { useFcResize } from './use-fc-resize'

const GRIP_STROKE = 1.2

/** Bottom-right corner grip. The gesture lives in `useFcResize`. */
export function FcResizeGrip({
  handlers,
  size,
  range,
}: Readonly<{
  handlers: ReturnType<typeof useFcResize>
  size: number
  range: { min: number; max: number }
}>) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a draggable corner grip, not a rule between sections
    <div
      role="separator"
      aria-label="Resize flight computer"
      aria-orientation="horizontal"
      aria-valuenow={size}
      aria-valuemin={range.min}
      aria-valuemax={range.max}
      tabIndex={0}
      {...handlers}
      className="absolute right-0 bottom-0 grid size-10 cursor-nwse-resize touch-none place-items-end justify-items-end p-1 text-muted-foreground outline-none focus-visible:ring-focus focus-visible:ring-ring"
    >
      <svg viewBox="0 0 10 10" className="size-3" aria-hidden>
        <path
          d="M9 3 3 9M9 6 6 9"
          fill="none"
          stroke="currentColor"
          style={{ strokeWidth: GRIP_STROKE, strokeLinecap: 'round' }}
        />
      </svg>
    </div>
  )
}
