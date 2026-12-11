'use client'

import { useRouter } from 'next/navigation'
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useState,
} from 'react'
import { EmptyNote } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { SheetBody } from '@/components/ui/sheet'
import type { DocSearchEntry } from '@/lib/docs/pages'
import { docHref } from '../_utils/doc-paths'
import { moveActive, searchDocs, searchOptions } from '../_utils/search-docs'
import { DocsSearchResults, optionId } from './docs-search-results'

type Props = {
  entries: DocSearchEntry[]
  inputRef: RefObject<HTMLInputElement | null>
  onClose: () => void
  /** Shown beside the search field. */
  action?: ReactNode
  /** Size class of the result area. */
  bodyClassName?: string
}

const ARROWS: Record<string, 1 | -1> = { ArrowDown: 1, ArrowUp: -1 }

/** The search field and its results; arrow keys move the highlighted row, Enter opens it. */
export function DocsSearchPanel(props: Readonly<Props>) {
  const { entries, inputRef, onClose, action, bodyClassName } = props
  const router = useRouter()
  const listId = useId()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const hits = searchDocs(entries, query)
  const options = searchOptions(hits)
  const active = options[index]
  const activeId = active ? optionId(listId, active.key) : undefined
  const term = query.trim()

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
  }, [activeId])

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const step = ARROWS[event.key]
    if (step) {
      event.preventDefault()
      setIndex(moveActive(index, step, options.length))
    } else if (event.key === 'Enter' && active) {
      event.preventDefault()
      onClose()
      router.push(docHref(active.slug, active.sectionId))
    }
  }

  return (
    <>
      <div className="flex items-center gap-stack-sm">
        <Input
          ref={inputRef}
          type="search"
          size="lg"
          role="combobox"
          aria-label="Search docs"
          aria-autocomplete="list"
          aria-expanded={options.length > 0}
          aria-controls={listId}
          aria-activedescendant={activeId}
          placeholder="Search docs"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setIndex(0)
          }}
          onKeyDown={onKeyDown}
        />
        {action}
      </div>
      <SheetBody className={bodyClassName}>
        {term === '' && <EmptyNote variant="inline">Type a word to search the docs.</EmptyNote>}
        {term !== '' && hits.length === 0 && (
          <EmptyNote variant="inline">No pages match &quot;{term}&quot;</EmptyNote>
        )}
        <DocsSearchResults listId={listId} hits={hits} activeKey={active?.key} onSelect={onClose} />
      </SheetBody>
    </>
  )
}
