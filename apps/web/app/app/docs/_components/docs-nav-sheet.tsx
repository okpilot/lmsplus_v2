'use client'

import { Menu } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Link } from '@/components/ui/link'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetFooter,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { DocsNav, type DocsNavGroup } from './docs-nav'

type Props = { groups: DocsNavGroup[]; defaultSlug: string }

/** The page list as a full-screen sheet, for screens too narrow for the left column. */
export function DocsNavSheet({ groups, defaultSlug }: Readonly<Props>) {
  const [open, setOpen] = useState(false)

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button variant="outline" className="lg:hidden" />}>
        <Menu aria-hidden />
        Menu
      </SheetTrigger>
      <SheetContent side="full">
        <SheetTitle>Docs</SheetTitle>
        <SheetBody>
          <DocsNav groups={groups} defaultSlug={defaultSlug} onNavigate={() => setOpen(false)} />
        </SheetBody>
        <SheetFooter>
          <Link href="/app/dashboard" tone="muted">
            Back to LMS Plus
          </Link>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
