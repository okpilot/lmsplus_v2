'use client'

import { useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { useUpdateSearchParams } from '@/app/app/_hooks/use-update-search-params'
import { EmptyDescription } from '@/components/ui/empty'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { parsePageParam } from '@/lib/utils/parse-page-param'
import { PaginationBar } from '../../../_components/pagination-bar'
import type { InternalExamCodeRow, ListCodesFilters } from '../types'
import { CodeRow } from './code-row'
import { STATUS_ITEMS } from './code-status-items'
import { VoidCodeDialog } from './void-code-dialog'

type Props = {
  rows: InternalExamCodeRow[]
  status?: ListCodesFilters['status']
  totalCount: number
  pageSize: number
}

export function CodesTable({ rows, status, totalCount, pageSize }: Readonly<Props>) {
  const updateSearchParams = useUpdateSearchParams()
  const searchParams = useSearchParams()
  const [voidId, setVoidId] = useState<string | null>(null)
  const page = parsePageParam(searchParams?.get('codesPage') ?? undefined)

  // A filter change can strand the user on an out-of-range page — reset to page 1.
  const onStatusChange = (value: string | null) =>
    updateSearchParams({
      status: value === null || value === '__all__' ? null : value,
      codesPage: null,
    })

  return (
    <div className="space-y-stack">
      <Select value={status ?? '__all__'} onValueChange={onStatusChange} items={STATUS_ITEMS}>
        <SelectTrigger className="w-col-md" aria-label="Status filter">
          <SelectValue placeholder="All" />
        </SelectTrigger>
        <SelectContent>
          {STATUS_ITEMS.map((item) => (
            <SelectItem key={item.value} value={item.value} label={item.label}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-col-code">Status</TableHead>
            <TableHead className="min-w-col-sm">Code</TableHead>
            <TableHead className="min-w-col-md">Student</TableHead>
            <TableHead className="min-w-col-sm">Subject</TableHead>
            <TableHead className="w-col-md">Issued (UTC)</TableHead>
            <TableHead className="w-col-md">Expires (UTC)</TableHead>
            <TableHead className="w-col-sm">Email</TableHead>
            <TableHead className="w-col-code">Action</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={8} className="p-section">
                <EmptyDescription className="text-center">No codes found</EmptyDescription>
              </TableCell>
            </TableRow>
          ) : (
            rows.map((r) => <CodeRow key={r.id} r={r} onVoid={setVoidId} />)
          )}
        </TableBody>
      </Table>

      <PaginationBar
        page={page}
        totalCount={totalCount}
        pageSize={pageSize}
        entityLabel="codes"
        paramKey="codesPage"
      />

      <VoidCodeDialog
        codeId={voidId}
        open={voidId !== null}
        onOpenChange={(o) => !o && setVoidId(null)}
      />
    </div>
  )
}
