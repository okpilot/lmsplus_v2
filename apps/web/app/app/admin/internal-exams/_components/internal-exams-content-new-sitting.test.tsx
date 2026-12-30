import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../attempts-queries', () => ({ listInternalExamAttempts: vi.fn() }))
vi.mock('../queries', () => ({ listInternalExamCodes: vi.fn() }))
vi.mock('../attempt-filter-options', () => ({ getAttemptFilterOptions: vi.fn() }))
vi.mock('../sittings/queries', () => ({
  listSittings: async () => ({ rows: [], totalCount: 0 }),
  listInvigilatorOptions: async () => [],
}))
vi.mock('./internal-exams-tabs', () => ({ InternalExamsTabs: () => null }))
vi.mock('../sittings/actions/create-sitting', () => ({ createSitting: vi.fn() }))
vi.mock('../sittings/actions/update-sitting', () => ({ updateSitting: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))
vi.mock('../sittings/_hooks/sitting-ui-context', () => ({
  useSittingUi: () => ({
    dlg: 'new',
    close: vi.fn(),
    setLocked: vi.fn(),
    setBanner: vi.fn(),
    consumeOpenedHere: () => true,
    locked: false,
    openerRef: { current: null },
  }),
}))

import { InternalExamsContent } from './internal-exams-content'

afterEach(() => {
  vi.useRealTimers()
})

describe('the new sitting popup', () => {
  it("starts at 09:00 UTC of the server's tomorrow when the browser's clock is one day ahead", async () => {
    vi.useFakeTimers({ now: new Date('2026-10-01T12:00:00Z'), toFake: ['Date'] })
    const page = await InternalExamsContent({
      tab: 'sittings',
      scope: 'upcoming',
      sittingsPage: 1,
      attemptsPage: 1,
      codesPage: 1,
      dlg: 'new',
    } as never)

    vi.setSystemTime(new Date('2026-10-02T12:00:00Z'))
    render(page)

    expect(screen.getByLabelText('Date and time (UTC)')).toHaveValue('2026-10-02T09:00')
  })
})
