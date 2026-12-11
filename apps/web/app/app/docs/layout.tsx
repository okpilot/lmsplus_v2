import type { ReactNode } from 'react'
import { requireAdmin } from '@/lib/auth/require-admin'
import { buildDocSearchIndex, DEFAULT_DOC_SLUG, listDocNavGroups } from '@/lib/docs/pages'
import { DocsNav } from './_components/docs-nav'
import { DocsTopBar } from './_components/docs-top-bar'

export default async function DocsLayout({ children }: Readonly<{ children: ReactNode }>) {
  await requireAdmin()
  const entries = await buildDocSearchIndex()
  const groups = listDocNavGroups()

  return (
    <div className="min-h-screen bg-card text-card-foreground">
      <DocsTopBar entries={entries} groups={groups} defaultSlug={DEFAULT_DOC_SLUG} />
      <aside className="fixed top-(--docs-header-h) bottom-0 left-0 hidden w-sidebar overflow-y-auto border-r border-border px-3 py-6 lg:block print:hidden">
        <DocsNav groups={groups} defaultSlug={DEFAULT_DOC_SLUG} />
      </aside>
      <main className="lg:pl-(--container-sidebar)">{children}</main>
    </div>
  )
}
