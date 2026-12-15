'use client'

import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
import { MobileNav } from './mobile-nav'
import { PhoneTopBar } from './phone-top-bar'
import { SidebarNav } from './sidebar-nav'

export function AppShell({ children }: Readonly<{ children: ReactNode }>) {
  const pathname = usePathname()
  const segments = pathname.split('/')
  const isFullscreen =
    segments.includes('session') || segments[2] === 'docs' || segments[2] === 'exam-running'

  if (isFullscreen) {
    return <div className="min-h-screen">{children}</div>
  }

  return (
    <div className="flex min-h-screen flex-col sm:flex-row">
      <PhoneTopBar />
      <aside className="sticky top-0 hidden h-dvh w-sidebar shrink-0 self-start sm:flex border-r border-border bg-card print:hidden">
        <SidebarNav />
      </aside>
      <div className="min-w-0 flex-1 px-gutter py-section pb-tab-clear sm:pb-section print:p-0">
        <div className="mx-auto max-w-content print:max-w-none">{children}</div>
      </div>
      <MobileNav />
    </div>
  )
}
