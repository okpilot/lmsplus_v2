'use client'

import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { BREAKPOINTS } from '@/lib/design/scale'
import type { DocSearchEntry } from '@/lib/docs/pages'
import { useMediaQuery } from '../_hooks/use-media-query'
import { DocsSearchPanel } from './docs-search-panel'

type Props = { entries: DocSearchEntry[]; open: boolean; onOpenChange: (open: boolean) => void }

const PHONE = `(width < ${BREAKPOINTS.sm})`
const TITLE = 'Search docs'

/** A full-screen sheet below `sm`; a dialog from `sm`. */
export function DocsSearchDialog({ entries, open, onOpenChange }: Readonly<Props>) {
  const inputRef = useRef<HTMLInputElement>(null)
  const isPhone = useMediaQuery(PHONE)
  const close = () => onOpenChange(false)

  if (isPhone) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="full" showCloseButton={false} initialFocus={inputRef}>
          <SheetTitle className="sr-only">{TITLE}</SheetTitle>
          <DocsSearchPanel
            entries={entries}
            inputRef={inputRef}
            onClose={close}
            action={<SheetClose render={<Button variant="ghost" />}>Close</SheetClose>}
          />
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-dialog-wide"
        showCloseButton={false}
        initialFocus={inputRef}
      >
        <DialogTitle className="sr-only">{TITLE}</DialogTitle>
        <DocsSearchPanel
          entries={entries}
          inputRef={inputRef}
          onClose={close}
          bodyClassName="max-h-(--half-screen)"
        />
      </DialogContent>
    </Dialog>
  )
}
