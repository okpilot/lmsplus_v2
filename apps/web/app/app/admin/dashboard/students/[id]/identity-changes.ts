import { requireAdmin } from '@/lib/auth/require-admin'
import { isPastEndPage } from '@/lib/utils/past-end-page'
import { IDENTITY_CHANGES_PAGE_SIZE, type IdentityChange } from '../../types'
import { getPeopleNames, type PersonName } from './queries'

export const FORMER_USER = 'Former user'
const THE_STUDENT = 'The student'

export type IdentityChangesResult = { changes: IdentityChange[]; totalCount: number; page: number }

function identityField(value: string): IdentityChange['field'] {
  if (value === 'full_name' || value === 'date_of_birth') return value
  throw new Error(`Unknown identity field: ${value}`)
}

function personLabel(person: PersonName | undefined): string {
  if (!person) return FORMER_USER
  return person.deactivated ? `${person.name} (deactivated)` : person.name
}

async function fetchPage(studentId: string, page: number) {
  const { supabase, organizationId } = await requireAdmin()
  const from = (page - 1) * IDENTITY_CHANGES_PAGE_SIZE
  const result = await supabase
    .from('user_identity_changes')
    .select('id, user_id, created_at, field, old_value, new_value, changed_by', { count: 'exact' })
    .eq('user_id', studentId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(from, from + IDENTITY_CHANGES_PAGE_SIZE - 1)
  return { result, organizationId }
}

/** One page of the changes of name and date of birth, newest first. Past the end: the first page. */
export async function getIdentityChanges(
  studentId: string,
  page: number,
): Promise<IdentityChangesResult> {
  const { result, organizationId } = await fetchPage(studentId, page)
  if (page > 1 && isPastEndPage(result)) return getIdentityChanges(studentId, 1)
  if (result.error) {
    console.error('[getIdentityChanges] Query error:', result.error.message)
    throw new Error('Failed to fetch identity changes')
  }

  const rows = result.data
  const people = await getPeopleNames(organizationId, [
    ...new Set(rows.map((row) => row.changed_by)),
  ])
  const changes = rows.map((row) => ({
    id: row.id,
    changedAt: row.created_at,
    field: identityField(row.field),
    oldValue: row.old_value,
    newValue: row.new_value,
    changedBy:
      row.changed_by === row.user_id ? THE_STUDENT : personLabel(people.get(row.changed_by)),
  }))
  return { changes, totalCount: result.count ?? 0, page }
}
