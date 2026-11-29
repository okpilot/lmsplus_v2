'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/ui/tabs'
import { useEntryStatusPoll } from '../_hooks/use-entry-status-poll'
import type { AvailableInternalExam, InternalExamHistoryEntry } from '../queries'
import { AvailableTab } from './available-tab'
import { MyReportsTab } from './my-reports-tab'

type Props = {
  available: AvailableInternalExam[]
  history: InternalExamHistoryEntry[]
}

type TabKey = 'available' | 'reports'

function readTabParam(value: string | null): TabKey {
  return value === 'reports' ? 'reports' : 'available'
}

export function InternalExamTabs({ available: initial, history }: Readonly<Props>) {
  const [dialogOpen, setDialogOpen] = useState(false)
  const available = useEntryStatusPoll(initial, dialogOpen)
  const searchParams = useSearchParams()
  const tabParam = searchParams.get('tab')
  const [tab, setTab] = useState<TabKey>(readTabParam(tabParam))
  // Re-sync when ?tab= changes via soft navigation (e.g., "Back" CTA from report page).
  useEffect(() => {
    setTab(readTabParam(tabParam))
  }, [tabParam])

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setTab(readTabParam(v as string))}
      className="space-y-section"
    >
      <TabsList aria-label="Internal exam sections">
        <TabsTab value="available" id="tab-available" data-testid="tab-available">
          Available
          {available.length > 0 && (
            <>
              {' '}
              <span
                data-testid="tab-available-badge"
                className="text-muted-foreground tabular-nums"
              >
                {available.length}
              </span>
            </>
          )}
        </TabsTab>
        <TabsTab value="reports" id="tab-reports" data-testid="tab-reports">
          My Reports
        </TabsTab>
      </TabsList>
      <TabsPanel value="available" data-testid="tabpanel-available">
        <AvailableTab rows={available} onDialogOpenChange={setDialogOpen} />
      </TabsPanel>
      <TabsPanel value="reports" data-testid="tabpanel-reports">
        <MyReportsTab rows={history} />
      </TabsPanel>
    </Tabs>
  )
}
