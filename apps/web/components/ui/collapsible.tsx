'use client'

import { Collapsible as CollapsiblePrimitive } from '@base-ui/react/collapsible'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

function Collapsible({ ...props }: Readonly<CollapsiblePrimitive.Root.Props>) {
  return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />
}

function CollapsibleTrigger({ ...props }: Readonly<CollapsiblePrimitive.Trigger.Props>) {
  return <CollapsiblePrimitive.Trigger data-slot="collapsible-trigger" {...props} />
}

function CollapsibleContent({ ...props }: Readonly<CollapsiblePrimitive.Panel.Props>) {
  return <CollapsiblePrimitive.Panel data-slot="collapsible-content" {...props} />
}

/** Chevron inside a `CollapsibleTrigger`; points down while the panel is open. */
function CollapsibleChevron({ className }: Readonly<{ className?: string }>) {
  return (
    <ChevronRight
      data-slot="collapsible-chevron"
      aria-hidden
      className={cn(
        'size-icon text-muted-foreground transition-transform in-data-panel-open:rotate-90',
        className,
      )}
    />
  )
}

export { Collapsible, CollapsibleChevron, CollapsibleContent, CollapsibleTrigger }
