import { unstable_rethrow } from 'next/navigation'
import { Heading } from '@/components/ui/heading'
import { ContentErrorFallback } from '../../../_components/content-error-fallback'
import { getIdentityChanges, type IdentityChangesResult } from '../identity-changes'
import { IdentityChangesTable } from './identity-changes-table'

type Props = { studentId: string; page: number }

async function readChanges({ studentId, page }: Props): Promise<IdentityChangesResult | null> {
  try {
    return await getIdentityChanges(studentId, page)
  } catch (error) {
    unstable_rethrow(error)
    return null
  }
}

export async function IdentityChangesContent(props: Readonly<Props>) {
  const result = await readChanges(props)
  return (
    <section className="space-y-stack">
      <Heading level={2}>Changes of name and date of birth</Heading>
      {result ? (
        <IdentityChangesTable {...result} />
      ) : (
        <ContentErrorFallback message="The changes could not be loaded. Reload the page to try again." />
      )}
    </section>
  )
}
