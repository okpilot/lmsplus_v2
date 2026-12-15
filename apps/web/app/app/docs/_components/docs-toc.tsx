'use client'

import { ChevronDown } from 'lucide-react'
import { useCallback, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Eyebrow } from '@/components/ui/heading'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useActiveSection } from '../_hooks/use-active-section'
import { useSearchShortcut } from '../_hooks/use-search-shortcut'

type Item = { id: string; heading: string }
type ListProps = {
  items: Item[]
  activeId?: string
  size: 'caption' | 'label'
  onSelect?: () => void
}

const TITLE = 'On this page'
const LINK =
  'outline-none focus-visible:outline-solid focus-visible:outline-focus focus-visible:outline-ring focus-visible:outline-offset-focus'

function TocList({ items, activeId, size, onSelect }: Readonly<ListProps>) {
  return (
    <ul
      className={`flex flex-col gap-stack-sm ${size === 'label' ? 'text-label' : 'text-caption'}`}
    >
      {items.map((item) => (
        <li key={item.id}>
          <a
            href={`#${item.id}`}
            aria-current={item.id === activeId ? 'location' : undefined}
            onClick={onSelect}
            className={`${LINK} ${
              item.id === activeId
                ? 'font-medium text-primary-text'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {item.heading}
          </a>
        </li>
      ))}
    </ul>
  )
}

/** A bar under the top bar on screens too narrow for the right column. */
function TocBar({ items, activeId }: Readonly<{ items: Item[]; activeId?: string }>) {
  const [open, setOpen] = useState(false)
  // The search shortcut opens the search dialog; the list closes under it.
  useSearchShortcut(useCallback(() => setOpen(false), []))
  const current = items.find((item) => item.id === activeId)

  return (
    <div className="sticky top-(--docs-header-h) z-sticky flex h-control-lg items-center gap-stack border-b border-border bg-card px-gutter wide:hidden print:hidden">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button variant="outline" size="sm" />}>
          {TITLE}
          <ChevronDown aria-hidden />
        </PopoverTrigger>
        <PopoverContent align="start">
          <TocList items={items} activeId={activeId} size="label" onSelect={() => setOpen(false)} />
        </PopoverContent>
      </Popover>
      <span className="truncate text-caption text-muted-foreground">{current?.heading}</span>
    </div>
  )
}

/** The list of the sections of the page; the section being read is marked. */
export function DocsToc({ items }: Readonly<{ items: Item[] }>) {
  const activeId = useActiveSection(items.map((item) => item.id))

  return (
    <>
      <TocBar items={items} activeId={activeId} />
      <aside
        aria-label={TITLE}
        className="fixed top-(--docs-header-h) right-0 bottom-0 hidden w-sidebar flex-col gap-stack overflow-y-auto border-l border-border px-6 py-6 wide:flex print:hidden"
      >
        <Eyebrow>{TITLE}</Eyebrow>
        <TocList items={items} activeId={activeId} size="caption" />
      </aside>
    </>
  )
}
