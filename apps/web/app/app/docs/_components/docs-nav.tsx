'use client'

import { usePathname } from 'next/navigation'
import { useState } from 'react'
import { bareButtonVariants } from '@/components/ui/button-variants'
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { ROW_CLASS, SidebarItem } from '../../_components/sidebar-item'
import { activeDocSlug, docHref } from '../_utils/doc-paths'

export type DocsNavGroup = { id: string; label: string; pages: { slug: string; title: string }[] }

type Props = { groups: DocsNavGroup[]; defaultSlug: string; onNavigate?: () => void }

type GroupProps = { group: DocsNavGroup; activeSlug: string; onNavigate?: () => void }

/** A group of pages; open at first when it holds the page being read. */
function NavGroup({ group, activeSlug, onNavigate }: Readonly<GroupProps>) {
  const hasActive = group.pages.some((page) => page.slug === activeSlug)
  const [toggled, setToggled] = useState<boolean>()

  return (
    <Collapsible open={toggled ?? hasActive} onOpenChange={setToggled}>
      <CollapsibleTrigger className={`flex items-center ${bareButtonVariants()} ${ROW_CLASS}`}>
        <span className="flex-1 text-left text-foreground">{group.label}</span>
        <CollapsibleChevron />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="ml-pad-control flex flex-col gap-0.5 border-l border-border py-stack-xs pl-stack-sm">
          {group.pages.map((page) => (
            <li key={page.slug}>
              <SidebarItem
                item={{ href: docHref(page.slug), label: page.title }}
                active={page.slug === activeSlug}
                onClick={onNavigate}
              />
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function DocsNav({ groups, defaultSlug, onNavigate }: Readonly<Props>) {
  const activeSlug = activeDocSlug(usePathname(), defaultSlug)

  return (
    <nav aria-label="Docs pages" className="flex flex-col gap-0.5">
      {groups.map((group) => (
        <NavGroup key={group.id} group={group} activeSlug={activeSlug} onNavigate={onNavigate} />
      ))}
    </nav>
  )
}
