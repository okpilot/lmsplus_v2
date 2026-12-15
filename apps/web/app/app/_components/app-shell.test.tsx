import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const { mockUsePathname } = vi.hoisted(() => ({
  mockUsePathname: vi.fn<() => string>(),
}))

vi.mock('next/navigation', () => ({
  usePathname: mockUsePathname,
}))

// Child components are layout-only; mock to keep tests fast and isolated
vi.mock('./mobile-nav', () => ({
  MobileNav: () => <div data-testid="mobile-nav" />,
}))
vi.mock('./sidebar-nav', () => ({
  SidebarNav: () => <nav data-testid="sidebar-nav" />,
}))
vi.mock('./phone-top-bar', () => ({
  PhoneTopBar: () => <div data-testid="phone-top-bar" />,
}))

// ---- Subject under test ---------------------------------------------------

import { AppShell } from './app-shell'

// ---- Tests ----------------------------------------------------------------

describe('AppShell', () => {
  it('renders the sidebar, phone strip and content when the pathname is not a session route', () => {
    mockUsePathname.mockReturnValue('/app/dashboard')
    render(<AppShell>Page content</AppShell>)

    expect(screen.getByTestId('sidebar-nav')).toBeInTheDocument()
    expect(screen.getByTestId('phone-top-bar')).toBeInTheDocument()
    expect(screen.getByText('Page content')).toBeInTheDocument()
  })

  it('renders the exam-running page without the sidebar or phone strip', () => {
    mockUsePathname.mockReturnValue('/app/exam-running')
    render(<AppShell>Exam running</AppShell>)

    expect(screen.getByText('Exam running')).toBeInTheDocument()
    expect(screen.queryByTestId('sidebar-nav')).not.toBeInTheDocument()
    expect(screen.queryByTestId('phone-top-bar')).not.toBeInTheDocument()
  })

  it('renders no top bar landmark on desktop', () => {
    mockUsePathname.mockReturnValue('/app/dashboard')
    render(<AppShell>Content</AppShell>)

    expect(screen.queryByRole('banner')).not.toBeInTheDocument()
    expect(screen.queryByRole('main')).not.toBeInTheDocument()
  })

  it('renders the sidebar inside a desktop-only pinned aside', () => {
    mockUsePathname.mockReturnValue('/app/dashboard')
    render(<AppShell>Content</AppShell>)

    const aside = screen.getByTestId('sidebar-nav').closest('aside')
    expect(aside?.className).toContain('sticky')
    expect(aside?.className).toContain('hidden')
    expect(within(aside as HTMLElement).getByTestId('sidebar-nav')).toBeInTheDocument()
  })

  it('hides the sidebar, and unpads the content, when printing', () => {
    mockUsePathname.mockReturnValue('/app/dashboard')
    render(<AppShell>Content</AppShell>)

    expect(screen.getByTestId('sidebar-nav').closest('aside')?.className).toContain('print:hidden')
    const inner = screen.getByText('Content')
    expect(inner.className).toContain('print:max-w-none')
    expect(inner.parentElement?.className).toContain('print:p-0')
  })

  it('draws the desktop sidebar as a card panel with a right border', () => {
    mockUsePathname.mockReturnValue('/app/dashboard')
    render(<AppShell>Content</AppShell>)

    const cls = (screen.getByTestId('sidebar-nav').closest('aside')?.className ?? '').split(/\s+/)
    expect(cls).toEqual(expect.arrayContaining(['bg-card', 'border-r', 'border-border']))
  })

  it('renders in fullscreen mode when the pathname includes /session', () => {
    mockUsePathname.mockReturnValue('/app/quiz/session')
    render(<AppShell>Session content</AppShell>)

    expect(screen.queryByTestId('sidebar-nav')).not.toBeInTheDocument()
    expect(screen.queryByTestId('phone-top-bar')).not.toBeInTheDocument()
    expect(screen.queryByTestId('mobile-nav')).not.toBeInTheDocument()
    expect(screen.getByText('Session content')).toBeInTheDocument()
  })

  it.each(['/app/docs', '/app/docs/overview'])('renders %s in fullscreen mode', (path) => {
    mockUsePathname.mockReturnValue(path)
    render(<AppShell>Docs content</AppShell>)

    expect(screen.queryByTestId('sidebar-nav')).not.toBeInTheDocument()
    expect(screen.queryByTestId('phone-top-bar')).not.toBeInTheDocument()
    expect(screen.queryByTestId('mobile-nav')).not.toBeInTheDocument()
    expect(screen.getByText('Docs content')).toBeInTheDocument()
  })

  it.each(['/app/admin/docs', '/app/docsx'])('keeps the sidebar on %s', (path) => {
    mockUsePathname.mockReturnValue(path)
    render(<AppShell>Other content</AppShell>)

    expect(screen.getByTestId('sidebar-nav')).toBeInTheDocument()
    expect(screen.getByTestId('mobile-nav')).toBeInTheDocument()
  })

  it('renders children in both normal and fullscreen modes', () => {
    mockUsePathname.mockReturnValue('/app/dashboard')
    const { rerender } = render(<AppShell>Normal child</AppShell>)
    expect(screen.getByText('Normal child')).toBeInTheDocument()

    mockUsePathname.mockReturnValue('/app/quiz/session')
    rerender(<AppShell>Session child</AppShell>)
    expect(screen.getByText('Session child')).toBeInTheDocument()
  })

  it('renders the mobile bottom navigation', () => {
    mockUsePathname.mockReturnValue('/app/dashboard')
    render(<AppShell>Content</AppShell>)

    expect(screen.getByTestId('mobile-nav')).toBeInTheDocument()
  })

  it('reserves bottom padding on the content area for the mobile bottom bar', () => {
    mockUsePathname.mockReturnValue('/app/dashboard')
    render(<AppShell>Content</AppShell>)

    const contentArea = screen.getByText('Content').parentElement
    expect(contentArea?.className).toContain('pb-tab-clear')
  })
})
