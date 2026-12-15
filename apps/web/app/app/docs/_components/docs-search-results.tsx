import { FileText } from 'lucide-react'
import Link from 'next/link'
import { Highlight } from '@/components/kit/highlight'
import { CardList, CardListRow } from '@/components/ui/card'
import { docHref } from '../_utils/doc-paths'
import type { DocSearchHit, SnippetPart } from '../_utils/search-docs'

type Props = {
  listId: string
  hits: DocSearchHit[]
  /** The key of the highlighted row. */
  activeKey?: string
  onSelect: () => void
}

type RowProps = {
  id: string
  href: string
  selected: boolean
  onSelect: () => void
  children: React.ReactNode
}

const ROW =
  'flex gap-stack-sm hover:bg-muted aria-selected:bg-primary-soft focus-visible:outline-solid focus-visible:outline-focus focus-visible:-outline-offset-focus focus-visible:outline-ring'

/** The DOM id of a result row; the search field points at it with `aria-activedescendant`. */
export const optionId = (listId: string, key: string) => `${listId}-${key}`

function Parts({ parts }: Readonly<{ parts: SnippetPart[] }>) {
  let offset = 0
  return parts.map((part) => {
    const key = offset
    offset += part.text.length
    return part.match ? <Highlight key={key}>{part.text}</Highlight> : part.text
  })
}

function OptionRow({ id, href, selected, onSelect, children }: Readonly<RowProps>) {
  return (
    <CardListRow
      render={
        <Link
          id={id}
          href={href}
          role="option"
          aria-selected={selected}
          tabIndex={-1}
          onClick={onSelect}
        />
      }
      className={ROW}
    >
      {children}
    </CardListRow>
  )
}

function RowText({ title, note }: Readonly<{ title: SnippetPart[]; note: SnippetPart[] | null }>) {
  return (
    <span className="min-w-0">
      <span className="block text-label-strong">
        <Parts parts={title} />
      </span>
      {note && (
        <span className="block text-caption text-muted-foreground">
          <Parts parts={note} />
        </span>
      )}
    </span>
  )
}

function HitGroup({ hit, ...shared }: Readonly<Omit<Props, 'hits'> & { hit: DocSearchHit }>) {
  const { listId, activeKey, onSelect } = shared
  return (
    <CardList>
      <OptionRow
        id={optionId(listId, hit.slug)}
        href={docHref(hit.slug)}
        selected={activeKey === hit.slug}
        onSelect={onSelect}
      >
        <FileText className="size-icon-lg shrink-0 text-muted-foreground" aria-hidden />
        <RowText title={hit.title} note={hit.summary} />
      </OptionRow>
      {hit.sections.map((section) => {
        const key = `${hit.slug}--${section.id}`
        return (
          <OptionRow
            key={key}
            id={optionId(listId, key)}
            href={docHref(hit.slug, section.id)}
            selected={activeKey === key}
            onSelect={onSelect}
          >
            <span className="size-icon-lg shrink-0" />
            <RowText title={section.heading} note={section.snippet} />
          </OptionRow>
        )
      })}
    </CardList>
  )
}

export function DocsSearchResults({ hits, ...shared }: Readonly<Props>) {
  return (
    <div
      id={shared.listId}
      role="listbox"
      aria-label="Search results"
      className="flex flex-col gap-stack"
    >
      {hits.map((hit) => (
        <HitGroup key={hit.slug} hit={hit} {...shared} />
      ))}
    </div>
  )
}
