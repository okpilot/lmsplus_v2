import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DailyActivity } from '@/lib/queries/analytics'
import { ActivityHeatmap } from './activity-heatmap'

function makeDay(day: string, total: number, correct = total, incorrect = 0): DailyActivity {
  return { day, total, correct, incorrect }
}

// jsdom doesn't implement scrollIntoView
const originalScrollIntoView = Element.prototype.scrollIntoView

describe('ActivityHeatmap', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-18T12:00:00Z'))
  })

  afterEach(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView
    vi.useRealTimers()
  })

  it('renders a day number for every day in the current month', () => {
    render(<ActivityHeatmap today="2026-03-18" data={[]} />)
    // March has 31 days — each rendered as a text node
    for (let d = 1; d <= 31; d++) {
      expect(screen.getByText(String(d))).toBeInTheDocument()
    }
  })

  it('shows the Daily Progress header', () => {
    render(<ActivityHeatmap today="2026-03-18" data={[]} />)
    expect(screen.getByRole('heading', { name: 'Daily Progress' })).toBeInTheDocument()
  })

  it('shows em dash for a past day with no activity', () => {
    render(<ActivityHeatmap today="2026-03-18" data={[]} />)
    const dashes = screen.getAllByText('—')
    expect(dashes.length).toBeGreaterThan(0)
  })

  it('shows total/correct/incorrect numbers for a day with activity', () => {
    render(<ActivityHeatmap today="2026-03-18" data={[makeDay('2026-03-10', 8, 6, 2)]} />)
    // Find the cell for day 10 and verify its specific values
    const dayLabel = screen.getByText('10')
    const cell = dayLabel.closest('div')!.querySelector('div')!
    expect(cell.querySelector('.text-foreground')?.textContent).toBe('8')
    expect(cell.querySelector('.text-success')?.textContent).toBe('6')
    expect(cell.querySelector('.text-danger')?.textContent).toBe('2')
  })

  it('marks today with ring-select', () => {
    render(<ActivityHeatmap today="2026-03-18" data={[makeDay('2026-03-18', 5)]} />)
    // Day 18 cell should have the ring
    const cells = document.querySelectorAll('.ring-select.ring-ring')
    expect(cells.length).toBe(1)
  })

  it("takes the month and today from the server when the browser's clock is one day ahead", () => {
    vi.setSystemTime(new Date('2026-03-01T12:00:00Z'))
    render(<ActivityHeatmap today="2026-02-28" data={[makeDay('2026-02-28', 5)]} />)
    expect(screen.getByText('February 2026')).toBeInTheDocument()
    const today = document.querySelectorAll('.ring-select.ring-ring')
    expect(today.length).toBe(1)
    expect(today[0]?.closest('[data-testid]')).toBe(screen.getByTestId('heatmap-cell-28'))
  })

  it('renders the month name and year in the header', () => {
    render(<ActivityHeatmap today="2026-03-18" data={[]} />)
    expect(screen.getByText('March 2026')).toBeInTheDocument()
  })

  it('renders the month header without UTC and the "UTC days" caption', () => {
    render(<ActivityHeatmap today="2026-03-18" data={[]} />)
    expect(screen.getByText('March 2026').textContent).not.toContain('UTC')
    expect(screen.getByText('UTC days')).toBeInTheDocument()
  })
})

describe('ActivityHeatmap — month navigation', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-18T12:00:00Z'))
  })

  afterEach(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView
    vi.useRealTimers()
  })

  it('navigates to the previous month when the back button is clicked', () => {
    render(<ActivityHeatmap today="2026-03-18" data={[]} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Previous month' })[0]!)
    expect(screen.getByText('February 2026')).toBeInTheDocument()
  })

  it('navigates back to current month after going forward from previous month', () => {
    render(<ActivityHeatmap today="2026-03-18" data={[]} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Previous month' })[0]!)
    expect(screen.getByText('February 2026')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Next month' })[0]!)
    expect(screen.getByText('March 2026')).toBeInTheDocument()
  })

  it('disables the forward button when viewing the current month', () => {
    render(<ActivityHeatmap today="2026-03-18" data={[]} />)
    const nextButtons = screen.getAllByRole('button', { name: 'Next month' })
    for (const btn of nextButtons) {
      expect(btn).toBeDisabled()
    }
  })

  it('enables the forward button when viewing a past month', () => {
    render(<ActivityHeatmap today="2026-03-18" data={[]} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Previous month' })[0]!)
    const nextButtons = screen.getAllByRole('button', { name: 'Next month' })
    expect(nextButtons.some((btn) => !btn.hasAttribute('disabled'))).toBe(true)
  })

  it('disables the back button after navigating 11 months back', () => {
    render(<ActivityHeatmap today="2026-03-18" data={[]} />)
    const backButton = screen.getAllByRole('button', { name: 'Previous month' })[0]!
    for (let i = 0; i < 11; i++) {
      fireEvent.click(backButton)
    }
    const allBackButtons = screen.getAllByRole('button', { name: 'Previous month' })
    for (const btn of allBackButtons) {
      expect(btn).toBeDisabled()
    }
  })

  it('shows April 2025 after navigating exactly 11 months back from March 2026', () => {
    render(<ActivityHeatmap today="2026-03-18" data={[]} />)
    const backButton = screen.getAllByRole('button', { name: 'Previous month' })[0]!
    for (let i = 0; i < 11; i++) {
      fireEvent.click(backButton)
    }
    expect(screen.getByText('April 2025')).toBeInTheDocument()
  })
})
