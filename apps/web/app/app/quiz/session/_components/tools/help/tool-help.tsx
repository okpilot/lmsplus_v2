'use client'

import { Popover as PopoverPrimitive } from '@base-ui/react/popover'
import { CircleHelp, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useIsDesktop } from '../../../_hooks/tools/use-is-desktop'
import { TOOL_HELP } from './tool-help-sections'

/** "?" button that opens the help card. "?", the close button, Esc or a click outside closes it. */
export function ToolHelp() {
  const desktop = useIsDesktop()
  const sections = TOOL_HELP.filter((x) => desktop || !x.desktopOnly)
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="How to use the tools"
            title="How to use the tools"
            data-testid="tool-help"
          />
        }
      >
        <CircleHelp />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="max-h-(--dialog-max-h) w-dialog-xs overflow-y-auto"
        data-testid="tool-help-card"
      >
        <div className="mb-2 flex items-center justify-between">
          <span className="text-label-strong text-foreground">How to use the tools</span>
          <PopoverPrimitive.Close
            render={<Button type="button" variant="ghost" size="icon-sm" aria-label="Close" />}
          >
            <X />
          </PopoverPrimitive.Close>
        </div>
        <dl className="flex flex-col gap-2 text-caption text-foreground">
          {sections.map((x) => (
            <div key={x.id}>
              <dt className="font-semibold">{x.heading}</dt>
              <dd className="text-muted-foreground">{x.text}</dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  )
}
