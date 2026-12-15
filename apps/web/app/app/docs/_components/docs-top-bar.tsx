import { Link } from '@/components/ui/link'
import type { DocSearchEntry } from '@/lib/docs/pages'
import { ThemeToggle } from '../../_components/theme-toggle'
import { Wordmark } from '../../_components/wordmark'
import { DOCS_ROOT } from '../_utils/doc-paths'
import type { DocsNavGroup } from './docs-nav'
import { DocsNavSheet } from './docs-nav-sheet'
import { DocsSearch } from './docs-search'

type Props = { entries: DocSearchEntry[]; groups: DocsNavGroup[]; defaultSlug: string }

export function DocsTopBar({ entries, groups, defaultSlug }: Readonly<Props>) {
  return (
    <header className="sticky top-0 z-nav flex h-(--docs-header-h) items-center gap-stack-lg border-b border-border bg-background px-gutter lg:px-6 print:hidden">
      <div className="flex flex-1 items-center gap-stack text-label">
        <Wordmark />
        <Link href={DOCS_ROOT} tone="muted">
          Docs
        </Link>
      </div>
      <DocsSearch entries={entries} />
      <div className="flex items-center justify-end gap-stack-sm text-label sm:flex-1">
        <Link href="/app/dashboard" tone="muted" className="hidden lg:inline">
          Back to LMS Plus
        </Link>
        <ThemeToggle />
        <DocsNavSheet groups={groups} defaultSlug={defaultSlug} />
      </div>
    </header>
  )
}
