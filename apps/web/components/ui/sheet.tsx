'use client'

import { Dialog as SheetPrimitive } from '@base-ui/react/dialog'
import { cva, type VariantProps } from 'class-variance-authority'
import { XIcon } from 'lucide-react'
import type * as React from 'react'
import { Button } from '@/components/ui/button'
import { DialogOverlay } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

const sheetVariants = cva(
  'fixed z-overlay flex flex-col gap-4 bg-popover p-dialog-pad text-body text-popover-foreground shadow-overlay duration-base outline-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0',
  {
    variants: {
      side: {
        top: 'inset-x-0 top-0 max-h-(--dialog-scroll-h) rounded-b-sheet data-open:slide-in-from-top data-closed:slide-out-to-top',
        bottom:
          'inset-x-0 bottom-0 max-h-(--dialog-scroll-h) rounded-t-sheet data-open:slide-in-from-bottom data-closed:slide-out-to-bottom',
        left: 'inset-y-0 left-0 w-full max-w-dialog-xs data-open:slide-in-from-left data-closed:slide-out-to-left',
        right:
          'inset-y-0 right-0 w-full max-w-dialog-xs data-open:slide-in-from-right data-closed:slide-out-to-right',
        full: 'inset-0',
      },
    },
    defaultVariants: { side: 'right' },
  },
)

function Sheet({ ...props }: Readonly<SheetPrimitive.Root.Props>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

function SheetTrigger({ ...props }: Readonly<SheetPrimitive.Trigger.Props>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({ ...props }: Readonly<SheetPrimitive.Close.Props>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

/** A panel fixed to one edge of the screen, or the full screen. */
function SheetContent({
  className,
  children,
  side,
  showCloseButton = true,
  ...props
}: Readonly<
  SheetPrimitive.Popup.Props & VariantProps<typeof sheetVariants> & { showCloseButton?: boolean }
>) {
  return (
    <SheetPrimitive.Portal>
      <DialogOverlay />
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        className={cn(sheetVariants({ side }), className)}
        {...props}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close
            data-slot="sheet-close"
            render={<Button variant="ghost" className="absolute top-2 right-2" size="icon-sm" />}
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Popup>
    </SheetPrimitive.Portal>
  )
}

/** The scrolling part of a sheet; bleeds to the sheet edges so a child ring is not cut. */
function SheetBody({ className, ...props }: Readonly<React.ComponentProps<'div'>>) {
  return (
    <div
      data-slot="sheet-body"
      className={cn(
        '-mx-dialog-pad min-h-0 flex-1 overflow-y-auto px-dialog-pad py-stack-xs',
        className,
      )}
      {...props}
    />
  )
}

function SheetFooter({ className, ...props }: Readonly<React.ComponentProps<'div'>>) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn(
        '-mx-dialog-pad -mb-dialog-pad mt-auto flex items-center justify-between gap-2 border-t bg-muted p-dialog-pad',
        className,
      )}
      {...props}
    />
  )
}

function SheetTitle({ className, ...props }: Readonly<SheetPrimitive.Title.Props>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn('text-heading', className)}
      {...props}
    />
  )
}

export { Sheet, SheetBody, SheetClose, SheetContent, SheetFooter, SheetTitle, SheetTrigger }
