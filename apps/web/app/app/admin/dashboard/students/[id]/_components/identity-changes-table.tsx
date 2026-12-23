import { PaginationBar } from '@/app/app/_components/pagination-bar'
import { EmptyNote } from '@/components/ui/empty'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatDateOfBirth } from '@/lib/identity/date-of-birth-label'
import { formatUtc } from '@/lib/utils/format-utc'
import { IDENTITY_CHANGES_PAGE_SIZE, type IdentityChange } from '../../../types'

const FIELD_LABEL: Record<IdentityChange['field'], string> = {
  full_name: 'Full name',
  date_of_birth: 'Date of birth',
}

function valueText(field: IdentityChange['field'], value: string | null): string {
  if (!value) return '—'
  return field === 'date_of_birth' ? formatDateOfBirth(value) : value
}

function changeTime(iso: string): string {
  return formatUtc(
    iso,
    { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' },
    { label: false },
  )
}

function ChangeRow({ change }: Readonly<{ change: IdentityChange }>) {
  return (
    <TableRow>
      <TableCell className="tabular-nums">{changeTime(change.changedAt)}</TableCell>
      <TableCell>{FIELD_LABEL[change.field]}</TableCell>
      <TableCell className="whitespace-normal">
        {valueText(change.field, change.oldValue)}
      </TableCell>
      <TableCell className="whitespace-normal">
        {valueText(change.field, change.newValue)}
      </TableCell>
      <TableCell className="whitespace-normal">{change.changedBy}</TableCell>
    </TableRow>
  )
}

type Props = { changes: IdentityChange[]; totalCount: number; page: number }

export function IdentityChangesTable({ changes, totalCount, page }: Readonly<Props>) {
  if (totalCount === 0) return <EmptyNote>No changes of name or date of birth.</EmptyNote>
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Time (UTC)</TableHead>
            <TableHead>Field</TableHead>
            <TableHead>Old value</TableHead>
            <TableHead>New value</TableHead>
            <TableHead>Changed by</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {changes.map((change) => (
            <ChangeRow key={change.id} change={change} />
          ))}
        </TableBody>
      </Table>
      <PaginationBar
        page={page}
        totalCount={totalCount}
        pageSize={IDENTITY_CHANGES_PAGE_SIZE}
        entityLabel="changes"
        paramKey="changes"
      />
    </>
  )
}
