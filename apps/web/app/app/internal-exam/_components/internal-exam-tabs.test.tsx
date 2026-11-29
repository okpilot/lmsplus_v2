import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}))
const { mockPoll } = vi.hoisted(() => ({ mockPoll: vi.fn() }))
vi.mock('../_hooks/use-entry-status-poll', () => ({ useEntryStatusPoll: mockPoll }))
vi.mock('./available-tab', () => ({
  AvailableTab: ({ rows }: { rows: { id: string }[] }) => (
    <div data-testid="available-rows">{rows.map((r) => r.id).join(',')}</div>
  ),
}))
vi.mock('./my-reports-tab', () => ({ MyReportsTab: () => <div>reports content</div> }))

import { InternalExamTabs } from './internal-exam-tabs'

const AVAILABLE = [{ id: 'a' }, { id: 'b' }] as never

describe('InternalExamTabs', () => {
  beforeEach(() => {
    mockPoll.mockImplementation((rows: unknown) => rows)
  })

  it('exposes the tab testids and marks the active tab with aria-selected', () => {
    render(<InternalExamTabs available={AVAILABLE} history={[]} />)
    expect(screen.getByRole('tablist')).toBeInTheDocument()
    expect(screen.getByTestId('tab-available')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('tab-reports')).toHaveAttribute('aria-selected', 'false')
  })

  it('reads the tab accessible name as "Available 2"', () => {
    render(<InternalExamTabs available={AVAILABLE} history={[]} />)
    expect(screen.getByRole('tab', { name: 'Available 2' })).toBeInTheDocument()
  })

  it('shows the reports panel under tabpanel-reports after clicking the reports tab', async () => {
    const user = userEvent.setup()
    render(<InternalExamTabs available={AVAILABLE} history={[]} />)
    await user.click(screen.getByTestId('tab-reports'))
    expect(screen.getByTestId('tab-reports')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('tabpanel-reports')).toBeInTheDocument()
  })

  it('links the active tab to the rendered panel with aria-controls', () => {
    render(<InternalExamTabs available={AVAILABLE} history={[]} />)
    const panel = screen.getByRole('tabpanel')
    expect(panel.id).not.toBe('')
    expect(screen.getByTestId('tab-available')).toHaveAttribute('aria-controls', panel.id)
  })

  it('renders the available count as muted text with testid tab-available-badge', () => {
    render(<InternalExamTabs available={AVAILABLE} history={[]} />)
    const badge = screen.getByTestId('tab-available-badge')
    expect(badge).toHaveTextContent('2')
    expect(badge).toHaveClass('text-muted-foreground', 'tabular-nums')
    expect(badge.className).not.toContain('bg-')
  })

  it('styles the active tab with the shared segmented look', () => {
    render(<InternalExamTabs available={AVAILABLE} history={[]} />)
    expect(screen.getByTestId('tab-available')).toHaveClass('data-active:border-primary')
  })

  it('calls the entry-status poll hook with the available rows and paused=false', () => {
    render(<InternalExamTabs available={AVAILABLE} history={[]} />)
    expect(mockPoll).toHaveBeenCalledWith(AVAILABLE, false)
    for (const call of mockPoll.mock.calls) expect(call).toHaveLength(2)
  })

  it('feeds the hook result to the list and the badge, so both shrink when a row drops', () => {
    mockPoll.mockImplementation((rows: { id: string }[]) => rows.filter((r) => r.id !== 'b'))
    render(<InternalExamTabs available={AVAILABLE} history={[]} />)
    expect(screen.getByTestId('available-rows')).toHaveTextContent('a')
    expect(screen.getByTestId('available-rows')).not.toHaveTextContent('b')
    expect(screen.getByTestId('tab-available-badge')).toHaveTextContent('1')
  })
})
