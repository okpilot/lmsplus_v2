'use client'

import { Search } from 'lucide-react'
import { useCallback, useState } from 'react'
import { Kbd } from '@/components/kit/kbd'
import { Button } from '@/components/ui/button'
import type { DocSearchEntry } from '@/lib/docs/pages'
import { useSearchShortcut } from '../_hooks/use-search-shortcut'
import { useShortcutLabel } from '../_hooks/use-shortcut-label'
import { DocsSearchDialog } from './docs-search-dialog'

export function DocsSearch({ entries }: Readonly<{ entries: DocSearchEntry[] }>) {
  const [open, setOpen] = useState(false)
  const show = useCallback(() => setOpen(true), [])
  const shortcut = useShortcutLabel()
  useSearchShortcut(show)

  return (
    <>
      <Button
        variant="outline"
        onClick={show}
        className="hidden w-full max-w-dialog-xs min-w-0 shrink sm:flex"
      >
        <Search aria-hidden />
        <span className="flex-1 text-left">Search docs</span>
        <Kbd>{shortcut}</Kbd>
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Search docs"
        onClick={show}
        className="sm:hidden"
      >
        <Search aria-hidden />
      </Button>
      <DocsSearchDialog entries={entries} open={open} onOpenChange={setOpen} />
    </>
  )
}
