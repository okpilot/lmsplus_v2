import Link from 'next/link'
import { NavIcon } from './nav-icon'
import type { NavItem } from './nav-items'

const ROW_BASE = 'h-control gap-2.5 rounded-control px-pad-control text-caption'
const INACTIVE = 'text-muted-foreground hover:bg-muted hover:text-foreground'
export const NAV_ACTIVE = 'bg-primary-soft font-medium text-primary-text'

/** Class for non-link rows (Button) that must align with SidebarItem. */
export const ROW_CLASS = `${ROW_BASE} w-full justify-start border-0 ${INACTIVE} dark:hover:bg-muted`

export function RowIcon({ paths }: Readonly<{ paths: string[] }>) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-icon-nav stroke-icon"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}

type SidebarItemProps = { item: NavItem; active: boolean; onClick?: () => void }

export function SidebarItem({ item, active, onClick }: Readonly<SidebarItemProps>) {
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={`flex items-center transition-colors ${ROW_BASE} ${active ? NAV_ACTIVE : INACTIVE}`}
    >
      {item.icon && <NavIcon name={item.icon} className="size-icon-nav" />}
      {item.label}
    </Link>
  )
}
