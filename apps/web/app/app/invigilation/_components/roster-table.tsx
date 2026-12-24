'use client'

import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty'
import {
  Table,
  TableBody,
  TableCaption,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useAdmitError } from '../_hooks/use-admit-error'
import { type AdmitContext, actionsColumn } from '../_utils/admit'
import type { Viewer } from '../[sittingId]/load-sitting-view'
import type { BirthDates } from '../birth-dates-query'
import type { RosterRow } from '../queries'
import { RosterRowView } from './roster-row'

function EmptyRoster() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyDescription>No candidates in this sitting.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

function RosterCaption({ shown, total }: Readonly<{ shown: number; total: number }>) {
  if (total <= shown) return null
  return <TableCaption>{`Showing ${shown} of ${total}`}</TableCaption>
}

function RosterHead({ admit }: Readonly<{ admit: AdmitContext | null }>) {
  return (
    <TableHeader>
      <TableRow>
        <TableHead className="w-10">
          <span className="sr-only">Details</span>
        </TableHead>
        <TableHead>Candidate</TableHead>
        <TableHead>Status</TableHead>
        <TableHead className="max-lg:hidden">Answered</TableHead>
        <TableHead>Time left</TableHead>
        <TableHead className="max-lg:hidden">Result</TableHead>
        {actionsColumn(admit) && (
          <TableHead className="w-1/4 text-right">
            <span className="sr-only">Actions</span>
          </TableHead>
        )}
      </TableRow>
    </TableHeader>
  )
}

type TableProps = {
  rows: RosterRow[]
  totalCount: number
  admit: AdmitContext | null
  /** null = the dates did not load. */
  birthDates: BirthDates | null
  viewer?: Viewer | null
  sittingId?: string
}

const NO_DATE = 'Date of birth not available'

function birthDateLine(birthDates: BirthDates | null, userId: string): string | null {
  if (birthDates === null) return null
  const text = birthDates.get(userId)
  return text === undefined ? NO_DATE : text
}

function RosterBody(props: Readonly<TableProps>) {
  const { rows, admit, birthDates, viewer = null, sittingId = '' } = props
  const [error, report] = useAdmitError(rows, admit)
  return (
    <TableBody>
      {rows.map((r) => (
        <RosterRowView
          key={r.entryId}
          row={r}
          birthDate={birthDateLine(birthDates, r.userId)}
          admit={admit}
          viewer={viewer}
          sittingId={sittingId}
          onError={report}
          error={error?.entryId === r.entryId ? error.text : null}
        />
      ))}
    </TableBody>
  )
}

export function RosterTable(props: Readonly<TableProps>) {
  if (props.rows.length === 0) return <EmptyRoster />
  return (
    <Table>
      <RosterCaption shown={props.rows.length} total={props.totalCount} />
      <RosterHead admit={props.admit} />
      <RosterBody {...props} />
    </Table>
  )
}
