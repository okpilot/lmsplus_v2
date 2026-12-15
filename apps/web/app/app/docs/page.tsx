import type { Metadata } from 'next'
import { requireAdmin } from '@/lib/auth/require-admin'
import { DEFAULT_DOC_SLUG, docPageTitle } from '@/lib/docs/pages'
import { DocsPage } from './_components/docs-page'

export const metadata: Metadata = { title: docPageTitle(DEFAULT_DOC_SLUG) }

export default async function DocsIndexPage() {
  await requireAdmin()
  return <DocsPage slug={DEFAULT_DOC_SLUG} />
}
