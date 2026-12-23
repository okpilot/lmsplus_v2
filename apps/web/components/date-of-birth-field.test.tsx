import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DateOfBirthField } from './date-of-birth-field'

describe('DateOfBirthField', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-23T23:30:00Z') })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('offers dates from 1 January 1900 to today in UTC', () => {
    render(<DateOfBirthField value="" onChange={() => {}} required />)

    const field = screen.getByLabelText('Date of birth')
    expect(field).toHaveAttribute('min', '1900-01-01')
    expect(field).toHaveAttribute('max', '2026-12-23')
  })
})
