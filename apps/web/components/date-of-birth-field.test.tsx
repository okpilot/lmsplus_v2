import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DateOfBirthField } from './date-of-birth-field'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('DateOfBirthField', () => {
  // Chrome empties a half-typed date when an upper limit appears after the first render.
  // Without an upper limit it takes a year with six digits.
  it('offers dates from 1 January 1900 to 31 December 9999 and asks the server for no time', async () => {
    const fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ now: Date.parse('2026-12-23T23:30:00Z') }),
    }))
    vi.stubGlobal('fetch', fetch)

    render(<DateOfBirthField value="" onChange={() => {}} required />)
    const field = screen.getByLabelText('Date of birth')
    await act(async () => {})

    expect(field).toHaveAttribute('min', '1900-01-01')
    expect(field).toHaveAttribute('max', '9999-12-31')
    expect(fetch).not.toHaveBeenCalled()
  })
})
