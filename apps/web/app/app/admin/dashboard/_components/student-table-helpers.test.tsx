// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { act, fireEvent, render, screen } from '@testing-library/react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DashboardStudent } from '../types'
import { formatRelativeTime, StudentRow } from './student-table-helpers'

const NOW = 1_800_000_000_000

beforeEach(() => {
  vi.resetAllMocks()
})

// ---------------------------------------------------------------------------
// formatRelativeTime
// ---------------------------------------------------------------------------

describe('formatRelativeTime', () => {
  // The browser's clock is one day ahead of the server's time in each case.
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW + 24 * 60 * 60_000, toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns "Never" when value is null', () => {
    expect(formatRelativeTime(null, NOW)).toBe('Never')
  })

  it('returns minutes when elapsed is under 60 minutes', () => {
    const iso = new Date(NOW - 30 * 60_000).toISOString()
    expect(formatRelativeTime(iso, NOW)).toBe('30m ago')
  })

  it('returns "0m ago" for a timestamp equal to now', () => {
    const iso = new Date(NOW).toISOString()
    expect(formatRelativeTime(iso, NOW)).toBe('0m ago')
  })

  it('returns hours when elapsed is 1–23 hours', () => {
    const iso = new Date(NOW - 5 * 60 * 60_000).toISOString()
    expect(formatRelativeTime(iso, NOW)).toBe('5h ago')
  })

  it('returns days when elapsed is 1–29 days', () => {
    const iso = new Date(NOW - 10 * 24 * 60 * 60_000).toISOString()
    expect(formatRelativeTime(iso, NOW)).toBe('10d ago')
  })

  it('returns months when elapsed is 30+ days', () => {
    const iso = new Date(NOW - 60 * 24 * 60 * 60_000).toISOString()
    expect(formatRelativeTime(iso, NOW)).toBe('2mo ago')
  })

  it('returns "1h ago" at the 60-minute boundary', () => {
    const iso = new Date(NOW - 60 * 60_000).toISOString()
    expect(formatRelativeTime(iso, NOW)).toBe('1h ago')
  })

  it('returns "1d ago" at the 24-hour boundary', () => {
    const iso = new Date(NOW - 24 * 60 * 60_000).toISOString()
    expect(formatRelativeTime(iso, NOW)).toBe('1d ago')
  })

  it('returns "29d ago" just before the month boundary', () => {
    const iso = new Date(NOW - 29 * 24 * 60 * 60_000).toISOString()
    expect(formatRelativeTime(iso, NOW)).toBe('29d ago')
  })

  it('returns "1mo ago" at the 30-day boundary', () => {
    const iso = new Date(NOW - 30 * 24 * 60 * 60_000).toISOString()
    expect(formatRelativeTime(iso, NOW)).toBe('1mo ago')
  })

  it('returns "Never" for invalid ISO strings', () => {
    expect(formatRelativeTime('not-a-date', NOW)).toBe('Never')
  })

  it('clamps future timestamps to "0m ago"', () => {
    const future = new Date(NOW + 60_000).toISOString()
    expect(formatRelativeTime(future, NOW)).toBe('0m ago')
  })
})

// ---------------------------------------------------------------------------
// StudentRow
// ---------------------------------------------------------------------------

function buildStudent(overrides: Partial<DashboardStudent> = {}): DashboardStudent {
  return {
    id: 'stu-1',
    fullName: 'Alice Martin',
    email: 'alice@example.com',
    lastActiveAt: null,
    sessionCount: 5,
    avgScore: 75,
    mastery: 70,
    isActive: true,
    ...overrides,
  }
}

describe('StudentRow', () => {
  it('renders student full name and email', () => {
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent()} onClick={vi.fn()} />
        </tbody>
      </table>,
    )
    expect(screen.getByText('Alice Martin')).toBeInTheDocument()
    expect(screen.getByText('alice@example.com')).toBeInTheDocument()
  })

  it('renders an em dash when full name is null', () => {
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent({ fullName: null })} onClick={vi.fn()} />
        </tbody>
      </table>,
    )
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('renders "Never" in the last-active cell when lastActiveAt is null', () => {
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent({ lastActiveAt: null })} onClick={vi.fn()} />
        </tbody>
      </table>,
    )
    expect(screen.getByText('Never')).toBeInTheDocument()
  })

  it('renders avgScore as percentage when present', () => {
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent({ avgScore: 88 })} onClick={vi.fn()} />
        </tbody>
      </table>,
    )
    expect(screen.getByText('88%')).toBeInTheDocument()
  })

  it('renders an em dash when avgScore is null', () => {
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent({ avgScore: null })} onClick={vi.fn()} />
        </tbody>
      </table>,
    )
    // The em dash for avgScore is the only '—' on this render path (fullName present)
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1)
  })

  it('renders Active as plain text when student is active', () => {
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent({ isActive: true })} onClick={vi.fn()} />
        </tbody>
      </table>,
    )
    expect(screen.getByText('Active')).toBeInTheDocument()
    expect(screen.getByText('Active').className).not.toContain('bg-')
    expect(screen.getByText('Active').closest('td')?.querySelector('span')).toHaveClass(
      'inline-flex',
    )
  })

  it('renders Inactive as muted text when student is not active', () => {
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent({ isActive: false })} onClick={vi.fn()} />
        </tbody>
      </table>,
    )
    expect(screen.getByText('Inactive')).toBeInTheDocument()
    expect(screen.getByText('Inactive')).toHaveClass('text-muted-foreground')
    expect(screen.getByText('Inactive').className).not.toContain('bg-')
  })

  it('greys an inactive row with text colour, not opacity', () => {
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent({ isActive: false })} onClick={vi.fn()} />
        </tbody>
      </table>,
    )
    const row = screen.getByRole('row')
    expect(row.className).not.toContain('opacity-60')
    expect(row).toHaveClass('text-muted-foreground')
  })

  it.each([
    [true, true],
    [false, false],
  ])('mastery 95 with isActive=%s has text-success: %s', (isActive, tone) => {
    render(
      <table>
        <tbody>
          <StudentRow
            now={NOW}
            student={buildStudent({ isActive, mastery: 95 })}
            onClick={vi.fn()}
          />
        </tbody>
      </table>,
    )
    const cell = screen.getByText('95%')
    if (tone) expect(cell).toHaveClass('text-success')
    else expect(cell).not.toHaveClass('text-success')
  })

  it('calls onClick when the row is clicked', () => {
    const onClick = vi.fn()
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent()} onClick={onClick} />
        </tbody>
      </table>,
    )
    fireEvent.click(screen.getByRole('row'))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('calls onClick when Enter is pressed on a focused row', () => {
    const onClick = vi.fn()
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent()} onClick={onClick} />
        </tbody>
      </table>,
    )
    const row = screen.getByRole('row')
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('calls onClick when Space is pressed on a focused row', () => {
    const onClick = vi.fn()
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent()} onClick={onClick} />
        </tbody>
      </table>,
    )
    const row = screen.getByRole('row')
    fireEvent.keyDown(row, { key: ' ' })
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('responds to Enter key when inactive (allows viewing historical stats)', () => {
    const onClick = vi.fn()
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent({ isActive: false })} onClick={onClick} />
        </tbody>
      </table>,
    )
    fireEvent.keyDown(screen.getByRole('row'), { key: 'Enter' })
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('responds to Space key when inactive (allows viewing historical stats)', () => {
    const onClick = vi.fn()
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent({ isActive: false })} onClick={onClick} />
        </tbody>
      </table>,
    )
    fireEvent.keyDown(screen.getByRole('row'), { key: ' ' })
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('responds to mouse click when inactive (allows viewing historical stats)', () => {
    const onClick = vi.fn()
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent({ isActive: false })} onClick={onClick} />
        </tbody>
      </table>,
    )
    fireEvent.click(screen.getByRole('row'))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('applies the success mastery colour class when mastery is 90 or above', () => {
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent({ mastery: 90 })} onClick={vi.fn()} />
        </tbody>
      </table>,
    )
    expect(screen.getByText('90%').className).toContain('text-success')
  })

  it('applies a neutral mastery colour, never danger or caution, when mastery is 30', () => {
    render(
      <table>
        <tbody>
          <StudentRow now={NOW} student={buildStudent({ mastery: 30 })} onClick={vi.fn()} />
        </tbody>
      </table>,
    )
    expect(screen.getByText('30%').className).not.toMatch(/text-(danger|caution)/)
  })
})

// ---------------------------------------------------------------------------
// StudentRow hydration
// ---------------------------------------------------------------------------

describe('StudentRow hydration', () => {
  const STUDENT = buildStudent({
    id: 'stu-1',
    fullName: 'Alice Martin',
    email: 'alice@example.com',
    lastActiveAt: new Date(NOW - 30_000).toISOString(),
    sessionCount: 1,
    avgScore: 50,
    mastery: 50,
    isActive: true,
  })

  function Tree() {
    return (
      <table>
        <tbody>
          <StudentRow now={NOW} student={STUDENT} onClick={() => undefined} />
        </tbody>
      </table>
    )
  }

  let container: HTMLDivElement | undefined
  const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const originalActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT

  afterEach(() => {
    container?.remove()
    container = undefined
    actEnv.IS_REACT_ACT_ENVIRONMENT = originalActEnv
    vi.restoreAllMocks()
  })

  it("hydrates the Last Active cell from the server's time when the browser's clock is one day ahead", async () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW + 24 * 60 * 60_000)
    const html = renderToString(<Tree />)
    expect(html).toContain('0m ago')
    const root = document.createElement('div')
    container = root
    root.innerHTML = html
    document.body.appendChild(root)
    const onRecoverableError = vi.fn()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    actEnv.IS_REACT_ACT_ENVIRONMENT = true

    await act(async () => {
      hydrateRoot(root, <Tree />, { onRecoverableError })
    })

    expect(onRecoverableError).not.toHaveBeenCalled()
    const hydrationLogs = consoleError.mock.calls.filter((c) => String(c[0]).includes('ydrat'))
    expect(hydrationLogs).toEqual([])
    expect(root).toHaveTextContent('0m ago')
  })
})
