import { render, screen, within } from '@testing-library/react'
import { Suspense } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockUsePathname } = vi.hoisted(() => ({
  mockUsePathname: vi.fn<() => string>(),
}))

vi.mock('next/navigation', () => ({
  usePathname: mockUsePathname,
}))

vi.mock('./sidebar-footer', () => ({
  SidebarFooter: () => <div data-testid="sidebar-footer" />,
}))

import { SidebarNav } from './sidebar-nav'
import { UserProvider } from './user-context'

const fulfilled = <T,>(v: T) =>
  Object.assign(Promise.resolve(v), { status: 'fulfilled' as const, value: v })

function renderNav(props: { userRole?: string; pending?: boolean } = {}) {
  const userRole = props.userRole ?? 'student'
  const user = props.pending
    ? new Promise<never>(() => {})
    : fulfilled({ displayName: 'Ada Pilot', userRole })
  render(
    <UserProvider user={user}>
      <Suspense fallback={null}>
        <SidebarNav />
      </Suspense>
    </UserProvider>,
  )
  return screen.getByRole('navigation', { name: 'Main navigation' })
}

beforeEach(() => {
  vi.resetAllMocks()
  mockUsePathname.mockReturnValue('/app/dashboard')
})

describe('SidebarNav', () => {
  it('renders the wordmark home link', () => {
    renderNav()
    expect(screen.getByRole('link', { name: 'lmsplus home' })).toHaveAttribute(
      'href',
      '/app/dashboard',
    )
  })

  it('renders the Learn and Progress groups with their links', () => {
    const nav = renderNav()
    expect(within(nav).getByText('Learn')).toBeInTheDocument()
    expect(within(nav).getByText('Progress')).toBeInTheDocument()
    for (const label of ['Dashboard', 'Quiz', 'VFR RT', 'Internal Exam', 'Reports']) {
      expect(within(nav).getByRole('link', { name: label })).toBeInTheDocument()
    }
  })

  it('keeps Settings out of the main groups', () => {
    const nav = renderNav()
    expect(within(nav).queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument()
  })

  it('links point to correct routes', () => {
    const nav = renderNav()
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
      'href',
      '/app/dashboard',
    )
    expect(within(nav).getByRole('link', { name: 'Quiz' })).toHaveAttribute('href', '/app/quiz')
    expect(within(nav).getByRole('link', { name: 'Reports' })).toHaveAttribute(
      'href',
      '/app/reports',
    )
    expect(within(nav).getByRole('link', { name: 'Internal Exam' })).toHaveAttribute(
      'href',
      '/app/internal-exam',
    )
  })

  it('marks the link matching the current pathname as the current page', () => {
    mockUsePathname.mockReturnValue('/app/quiz')
    const nav = renderNav()
    expect(within(nav).getByRole('link', { name: 'Quiz' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current')
  })

  it('marks the parent link as current when on a sub-path', () => {
    mockUsePathname.mockReturnValue('/app/quiz/session')
    const nav = renderNav()
    expect(within(nav).getByRole('link', { name: 'Quiz' })).toHaveAttribute('aria-current', 'page')
  })

  it('shows the Admin group with its links for admins', () => {
    const nav = renderNav({ userRole: 'admin' })
    expect(within(nav).getByText('Admin')).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'Students' })).toHaveAttribute(
      'href',
      '/app/admin/students',
    )
    expect(within(nav).getByRole('link', { name: 'Questions' })).toHaveAttribute(
      'href',
      '/app/admin/questions',
    )
    expect(within(nav).getByRole('link', { name: 'Internal Exams' })).toHaveAttribute(
      'href',
      '/app/admin/internal-exams',
    )
  })

  it('hides the Admin group for students', () => {
    const nav = renderNav({ userRole: 'student' })
    expect(within(nav).queryByText('Admin')).not.toBeInTheDocument()
    expect(within(nav).queryByRole('link', { name: 'Students' })).not.toBeInTheDocument()
  })

  it('shows the Docs link to admins', () => {
    const nav = renderNav({ userRole: 'admin' })
    expect(within(nav).getByRole('link', { name: 'Docs' })).toHaveAttribute('href', '/app/docs')
  })

  it.each(['student', 'instructor'])('hides the Docs link from a %s', (userRole) => {
    const nav = renderNav({ userRole })
    expect(within(nav).queryByRole('link', { name: 'Docs' })).not.toBeInTheDocument()
  })

  it('renders the footer', () => {
    renderNav()
    expect(screen.getByTestId('sidebar-footer')).toBeInTheDocument()
  })

  it('shows the base groups and no Admin group while the user is still loading', () => {
    const nav = renderNav({ pending: true })
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).toBeInTheDocument()
    expect(within(nav).queryByText('Admin')).not.toBeInTheDocument()
  })

  it('has no collapse control', () => {
    renderNav()
    expect(screen.queryByRole('button', { name: /collapse|expand/i })).not.toBeInTheDocument()
  })

  it('renders group labels as shared eyebrows', () => {
    const nav = renderNav()
    expect(within(nav).getByText('Learn')).toHaveClass('text-overline')
  })

  describe('Exam invigilation', () => {
    const LEARN_LINKS = ['Dashboard', 'Quiz', 'VFR RT', 'Internal Exam', 'Reports']

    it('shows an instructor only the Invigilation group', () => {
      const nav = renderNav({ userRole: 'instructor' })
      expect(within(nav).getByText('Invigilation')).toBeInTheDocument()
      expect(within(nav).getByRole('link', { name: 'Exam invigilation' })).toHaveAttribute(
        'href',
        '/app/invigilation',
      )
      for (const label of LEARN_LINKS) {
        expect(within(nav).queryByRole('link', { name: label })).not.toBeInTheDocument()
      }
      for (const label of ['Learn', 'Progress', 'Admin']) {
        expect(within(nav).queryByText(label)).not.toBeInTheDocument()
      }
      expect(within(nav).queryByRole('link', { name: 'Students' })).not.toBeInTheDocument()
    })

    it('shows an admin the Learn, Progress, Invigilation and Admin groups in order', () => {
      const nav = renderNav({ userRole: 'admin' })
      const labels = ['Learn', 'Progress', 'Invigilation', 'Admin'].map((t) =>
        within(nav).getByText(t),
      )
      for (let i = 1; i < labels.length; i++) {
        const prev = labels[i - 1] as HTMLElement
        const cur = labels[i] as HTMLElement
        expect(prev.compareDocumentPosition(cur) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      }
      expect(within(nav).getByRole('link', { name: 'Exam invigilation' })).toBeInTheDocument()
      const dashboards = within(nav).getAllByRole('link', { name: 'Dashboard' })
      expect(dashboards.map((l) => l.getAttribute('href'))).toEqual([
        '/app/dashboard',
        '/app/admin/dashboard',
      ])
    })

    it('shows a student no Invigilation link or group', () => {
      const nav = renderNav({ userRole: 'student' })
      expect(within(nav).queryByRole('link', { name: 'Exam invigilation' })).not.toBeInTheDocument()
      expect(within(nav).queryByText('Invigilation')).not.toBeInTheDocument()
    })

    it('shows the Learn groups and no Invigilation link while the user is still loading', () => {
      const nav = renderNav({ pending: true })
      expect(within(nav).getByText('Learn')).toBeInTheDocument()
      expect(within(nav).queryByRole('link', { name: 'Exam invigilation' })).not.toBeInTheDocument()
    })

    it('marks Exam invigilation current on a sitting sub-path', () => {
      mockUsePathname.mockReturnValue('/app/invigilation/abc')
      const nav = renderNav({ userRole: 'instructor' })
      expect(within(nav).getByRole('link', { name: 'Exam invigilation' })).toHaveAttribute(
        'aria-current',
        'page',
      )
    })
  })
})
