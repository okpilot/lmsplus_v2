export type NavItem = {
  href: string
  label: string
  icon?:
    | 'home'
    | 'file-question'
    | 'bar-chart'
    | 'book-open'
    | 'list'
    | 'users'
    | 'settings'
    | 'clipboard-check'
    | 'shield-check'
    | 'help-circle'
}

export const NAV_ITEMS: NavItem[] = [
  { href: '/app/dashboard', label: 'Dashboard', icon: 'home' },
  { href: '/app/quiz', label: 'Quiz', icon: 'file-question' },
  { href: '/app/vfr-rt', label: 'VFR RT', icon: 'book-open' },
  { href: '/app/internal-exam', label: 'Internal Exam', icon: 'shield-check' },
  { href: '/app/reports', label: 'Reports', icon: 'bar-chart' },
  { href: '/app/settings', label: 'Settings', icon: 'settings' },
]

export const ADMIN_NAV_ITEMS: NavItem[] = [
  { href: '/app/admin/dashboard', label: 'Dashboard', icon: 'bar-chart' },
  { href: '/app/admin/syllabus', label: 'Syllabus', icon: 'book-open' },
  { href: '/app/admin/questions', label: 'Questions', icon: 'list' },
  { href: '/app/admin/students', label: 'Students', icon: 'users' },
  { href: '/app/admin/exam-config', label: 'Exam Config', icon: 'clipboard-check' },
  { href: '/app/admin/internal-exams', label: 'Internal Exams', icon: 'shield-check' },
  { href: '/app/docs', label: 'Docs', icon: 'help-circle' },
]

export const INVIGILATOR_NAV_ITEMS: NavItem[] = [
  { href: '/app/invigilation', label: 'Exam invigilation', icon: 'clipboard-check' },
]

export function isActivePath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`)
}

function pickByHref(hrefs: string[]): NavItem[] {
  return NAV_ITEMS.filter((item) => hrefs.includes(item.href))
}

export const SIDEBAR_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Learn',
    items: pickByHref(['/app/dashboard', '/app/quiz', '/app/vfr-rt', '/app/internal-exam']),
  },
  { label: 'Progress', items: pickByHref(['/app/reports']) },
]

export const SETTINGS_ITEM: NavItem | undefined = NAV_ITEMS.find(
  (item) => item.href === '/app/settings',
)

export type NavViewer = { userRole: string; courseCodes?: readonly string[] | null }

/** Drops VFR RT for a student whose known enrolments lack VFR_RT. Access stays enforced by RLS. */
export function visibleNavItems(items: NavItem[], viewer: NavViewer): NavItem[] {
  const { userRole, courseCodes } = viewer
  if (userRole !== 'student' || !Array.isArray(courseCodes)) return items
  if (courseCodes.includes('VFR_RT')) return items
  return items.filter((item) => item.href !== '/app/vfr-rt')
}
