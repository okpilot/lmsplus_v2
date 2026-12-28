'use client'

import { useSearchParams } from 'next/navigation'
import { type ReactNode, startTransition, useOptimistic } from 'react'
import { useUpdateSearchParams } from '@/app/app/_hooks/use-update-search-params'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/ui/tabs'
import { readTabParam, type StudentsTab, tabHref } from '../_utils/tab-url'

type Props = {
  students: ReactNode
  groups: ReactNode
}

export function StudentsTabs({ students, groups }: Readonly<Props>) {
  const searchParams = useSearchParams()
  const update = useUpdateSearchParams()
  const tab = readTabParam(searchParams.get('tab'))
  // The clicked tab shows while its navigation is pending.
  const [shown, setShown] = useOptimistic(tab)
  const search = searchParams.toString()
  const select = (to: StudentsTab) => {
    const live = new URLSearchParams(window.location.search)
    // Tabs activate on focus and on click: the second call finds its tab in the address.
    if (readTabParam(live.get('tab')) === to) return
    // A list change is still loading: `replaceState` alone would drop it.
    if (live.toString() !== search) {
      startTransition(() => {
        setShown(to)
        update({ tab: to === 'groups' ? to : null })
      })
    } else
      window.history.replaceState(null, '', `${window.location.pathname}${tabHref(search, to)}`)
  }

  return (
    <Tabs
      value={shown}
      onValueChange={(v) => select(readTabParam(v as string))}
      className="space-y-section"
    >
      <TabsList aria-label="Student sections">
        <TabsTab value="students" id="tab-students" data-testid="tab-students">
          Students
        </TabsTab>
        <TabsTab value="groups" id="tab-groups" data-testid="tab-groups">
          Groups
        </TabsTab>
      </TabsList>
      <TabsPanel value="students" keepMounted data-testid="tabpanel-students">
        {students}
      </TabsPanel>
      <TabsPanel value="groups" keepMounted data-testid="tabpanel-groups">
        {groups}
      </TabsPanel>
    </Tabs>
  )
}
