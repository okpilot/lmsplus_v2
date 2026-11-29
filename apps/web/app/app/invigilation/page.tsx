import { PageHeader } from '@/components/ui/heading'
import { requireStaff } from '@/lib/auth/require-staff'
import { parsePageParam } from '@/lib/utils/parse-page-param'
import { SittingsTabs } from './_components/sittings-tabs'
import { listMySittings } from './queries'
import { parseScope } from './sitting-scopes'

export const dynamic = 'force-dynamic'

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

const DESCRIPTION = {
  admin: 'All sittings in your organization.',
  instructor: 'Sittings assigned to you.',
} as const

export default async function InvigilationPage({ searchParams }: Readonly<PageProps>) {
  const { role } = await requireStaff()
  const sp = await searchParams
  const scope = parseScope(sp.tab)
  const { rows, totalCount, page } = await listMySittings(scope, parsePageParam(sp.page))
  return (
    <main className="space-y-section">
      <PageHeader title="Exam invigilation" description={DESCRIPTION[role]} />
      <SittingsTabs scope={scope} rows={rows} totalCount={totalCount} page={page} role={role} />
    </main>
  )
}
