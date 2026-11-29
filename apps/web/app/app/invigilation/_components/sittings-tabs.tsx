'use client'

import { PaginationBar } from '@/app/app/_components/pagination-bar'
import { useUpdateSearchParams } from '@/app/app/_hooks/use-update-search-params'
import { PAGE_SIZE } from '@/app/app/admin/internal-exams/pagination'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/ui/tabs'
import type { SittingListRow } from '../queries'
import { parseScope, SITTING_SCOPES, type SittingScope } from '../sitting-scopes'
import { SittingsList } from './sittings-list'

type Props = {
  scope: SittingScope
  rows: SittingListRow[]
  totalCount: number
  page: number
  role: 'admin' | 'instructor'
}

const TABS: { value: SittingScope; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'past', label: 'Past' },
]

export function SittingsTabs({ scope, rows, totalCount, page, role }: Readonly<Props>) {
  const updateParams = useUpdateSearchParams()
  const onChange = (value: unknown) => {
    const next = parseScope(typeof value === 'string' ? value : undefined)
    if (next === scope) return
    updateParams({ tab: next === 'today' ? null : next, page: null })
  }
  return (
    <Tabs value={scope} onValueChange={onChange}>
      <TabsList>
        {TABS.map((t) => (
          <TabsTab key={t.value} value={t.value}>
            {t.label}
          </TabsTab>
        ))}
      </TabsList>
      {SITTING_SCOPES.map((value) => (
        <TabsPanel key={value} value={value} className="mt-stack space-y-stack">
          {value === scope && (
            <>
              <SittingsList rows={rows} scope={scope} page={page} role={role} />
              {totalCount > PAGE_SIZE && (
                <PaginationBar
                  page={page}
                  pageSize={PAGE_SIZE}
                  totalCount={totalCount}
                  entityLabel="sittings"
                />
              )}
            </>
          )}
        </TabsPanel>
      ))}
    </Tabs>
  )
}
