import Link from 'next/link'
import { requireStaff } from '@/lib/auth/require-staff'
import { SittingBody } from '../_components/sitting-body'
import { backHref } from '../list-query'
import { loadSittingView } from './load-sitting-view'
import { parseSittingId } from './parse-sitting-id'

type PageProps = {
  params: Promise<{ sittingId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function SittingPage({ params, searchParams }: Readonly<PageProps>) {
  await requireStaff()
  const sittingId = parseSittingId((await params).sittingId)
  const view = await loadSittingView(sittingId)
  return (
    <main className="space-y-section">
      <nav className="text-caption text-muted-foreground">
        <Link href={backHref(await searchParams)} className="hover:text-foreground hover:underline">
          Exam invigilation
        </Link>
        <span className="mx-1.5">/</span>
        <span className="text-foreground">Sitting</span>
      </nav>
      <SittingBody view={view} />
    </main>
  )
}
