import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const getDashboardStudents = vi.hoisted(() => vi.fn())
vi.mock('../queries', () => ({ getDashboardStudents }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/app/admin/dashboard',
  useSearchParams: () => new URLSearchParams(),
  unstable_rethrow: () => {},
}))

import { StudentTableContent } from './student-table-content'

afterEach(() => {
  vi.useRealTimers()
})

describe('the student table', () => {
  it("counts the last activity up to the server's time when the browser's clock is one day ahead", async () => {
    getDashboardStudents.mockResolvedValue({
      students: [
        {
          id: 'stu-1',
          fullName: 'Alice Martin',
          email: 'alice@example.com',
          lastActiveAt: '2026-10-01T11:55:00.000Z',
          sessionCount: 1,
          avgScore: 50,
          mastery: 50,
          isActive: true,
        },
      ],
      totalCount: 1,
    })
    vi.useFakeTimers({ now: new Date('2026-10-01T12:00:00Z'), toFake: ['Date'] })
    const table = await StudentTableContent({
      filters: { range: '30d', page: 1, sort: 'name', dir: 'asc', status: undefined },
    })

    vi.setSystemTime(new Date('2026-10-02T12:00:00Z'))
    render(table)

    expect(screen.getByRole('cell', { name: '5m ago' })).toBeInTheDocument()
  })
})
