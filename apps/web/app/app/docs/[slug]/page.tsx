import type { Metadata } from 'next'
import { requireAdmin } from '@/lib/auth/require-admin'
import { docPageTitle } from '@/lib/docs/pages'
import { DocsPage } from '../_components/docs-page'

type PageProps = { params: Promise<{ slug: string }> }

export async function generateMetadata({ params }: Readonly<PageProps>): Promise<Metadata> {
  await requireAdmin()
  const { slug } = await params
  return { title: docPageTitle(slug) }
}

export default async function DocsSlugPage({ params }: Readonly<PageProps>) {
  await requireAdmin()
  const { slug } = await params
  return <DocsPage slug={slug} />
}
