'use client'

import type * as React from 'react'

import { cn } from '@/lib/utils'

function Label({ className, ...props }: Readonly<React.ComponentProps<'label'>>) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: htmlFor and children are passed via spread props
    <label
      data-slot="label"
      className={cn(
        'flex items-center gap-2 text-label text-muted-foreground select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-disabled peer-disabled:cursor-not-allowed peer-disabled:opacity-disabled has-[>[data-disabled]]:cursor-not-allowed has-[>[data-disabled]]:opacity-disabled has-[>[data-disabled]]:[&>[data-disabled]]:opacity-100',
        className,
      )}
      {...props}
    />
  )
}

export { Label }
