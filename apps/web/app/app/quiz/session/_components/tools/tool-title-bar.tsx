'use client'

import { GripHorizontal, X } from 'lucide-react'
import type { PointerEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Heading } from '@/components/ui/heading'

type DragHandlers = {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void
  onPointerMove: (e: PointerEvent<HTMLElement>) => void
  onPointerUp: () => void
  onPointerCancel: () => void
  onLostPointerCapture: () => void
}

/** Drag handle with the window title and the Close button. */
export function ToolTitleBar({
  titleId,
  title,
  drag,
  onClose,
}: Readonly<{ titleId: string; title: string; drag: DragHandlers; onClose: () => void }>) {
  return (
    <div
      {...drag}
      className="flex h-10 shrink-0 touch-none items-center justify-between gap-2 border-b border-border pr-1 pl-3 select-none sm:cursor-grab sm:active:cursor-grabbing"
    >
      <div className="flex items-center gap-2 text-muted-foreground">
        <GripHorizontal className="size-icon-sm max-sm:hidden" aria-hidden />
        <Heading level={2} id={titleId} className="text-label-strong text-foreground">
          {title}
        </Heading>
      </div>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}>
        <X />
      </Button>
    </div>
  )
}
