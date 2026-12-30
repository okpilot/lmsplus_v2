import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  // The clock of the server keeps its answer for the whole app, so each test loads its own.
  vi.resetModules()
  // The browser's clock is one day ahead of the server.
  vi.useFakeTimers({ now: new Date('2026-12-24T23:30:00Z') })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function renderField() {
  const { DateOfBirthField } = await import('./date-of-birth-field')
  render(<DateOfBirthField value="" onChange={() => {}} required />)
  return screen.getByLabelText('Date of birth')
}

describe('DateOfBirthField', () => {
  it('offers dates from 1 January 1900 with no upper limit while the server has not answered', async () => {
    vi.stubGlobal('fetch', () => new Promise(() => {}))

    const field = await renderField()

    expect(field).toHaveAttribute('min', '1900-01-01')
    expect(field).not.toHaveAttribute('max')
  })

  it("offers dates up to the server's today in UTC", async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 200,
      json: async () => ({ now: Date.parse('2026-12-23T23:30:00Z') }),
    }))

    const field = await renderField()
    await vi.waitFor(() => expect(field).toHaveAttribute('max', '2026-12-23'))
  })
})
