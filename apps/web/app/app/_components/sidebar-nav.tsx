'use client'

import { usePathname } from 'next/navigation'
import { Suspense } from 'react'
import { Eyebrow } from '@/components/ui/heading'
import {
  ADMIN_NAV_ITEMS,
  INVIGILATOR_NAV_ITEMS,
  isActivePath,
  type NavItem,
  SIDEBAR_GROUPS,
  visibleNavItems,
} from './nav-items'
import { SidebarFooter } from './sidebar-footer'
import { SidebarItem } from './sidebar-item'
import { useUser } from './user-context'
import { Wordmark } from './wordmark'

const VFR_RT_HREF = '/app/vfr-rt'

/** Leaf gate: suspends on the user alone, so other items render immediately. Hidden until known. */
function VfrRtItem(props: Readonly<{ item: NavItem; active: boolean }>) {
  const { userRole, courseCodes } = useUser()
  // Hidden marker: e2e waits on it before asserting the entry is absent.
  if (visibleNavItems([props.item], { userRole, courseCodes }).length === 0)
    return <span hidden data-testid="vfr-rt-nav-ready" />
  return <SidebarItem {...props} />
}

function VfrRtNavGate(props: Readonly<{ item: NavItem; active: boolean }>) {
  return (
    <Suspense fallback={null}>
      <VfrRtItem {...props} />
    </Suspense>
  )
}

function NavGroup({
  label,
  items,
  pathname,
}: Readonly<{ label: string; items: NavItem[]; pathname: string }>) {
  return (
    <div className="flex flex-col gap-0.5">
      <Eyebrow className="px-pad-control pb-1">{label}</Eyebrow>
      {items.map((item) => {
        const Item = item.href === VFR_RT_HREF ? VfrRtNavGate : SidebarItem
        return <Item key={item.href} item={item} active={isActivePath(pathname, item.href)} />
      })}
    </div>
  )
}

function AdminNavGroup({ pathname }: Readonly<{ pathname: string }>) {
  if (useUser().userRole !== 'admin') return null
  return <NavGroup label="Admin" items={ADMIN_NAV_ITEMS} pathname={pathname} />
}

function LearnGroups({ pathname }: Readonly<{ pathname: string }>) {
  return SIDEBAR_GROUPS.map((group) => (
    <NavGroup key={group.label} {...group} pathname={pathname} />
  ))
}

/** Instructors see no student groups. Fallback shows them so students and admins get no flash. */
function StudentGroups({ pathname }: Readonly<{ pathname: string }>) {
  if (useUser().userRole === 'instructor') return null
  return <LearnGroups pathname={pathname} />
}

function InvigilationNavGroup({ pathname }: Readonly<{ pathname: string }>) {
  const { userRole } = useUser()
  if (userRole !== 'admin' && userRole !== 'instructor') return null
  return <NavGroup label="Invigilation" items={INVIGILATOR_NAV_ITEMS} pathname={pathname} />
}

export function SidebarNav() {
  const pathname = usePathname()

  return (
    <div className="flex h-full w-full flex-col gap-nav-gap px-3 py-6">
      <span className="px-pad-control">
        <Wordmark />
      </span>
      <nav
        aria-label="Main navigation"
        className="flex min-h-0 flex-1 flex-col gap-nav-gap overflow-y-auto"
      >
        <Suspense fallback={<LearnGroups pathname={pathname} />}>
          <StudentGroups pathname={pathname} />
        </Suspense>
        <Suspense fallback={null}>
          <InvigilationNavGroup pathname={pathname} />
        </Suspense>
        <Suspense fallback={null}>
          <AdminNavGroup pathname={pathname} />
        </Suspense>
      </nav>
      <SidebarFooter />
    </div>
  )
}
