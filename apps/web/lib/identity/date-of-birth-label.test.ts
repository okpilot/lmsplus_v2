import { describe, expect, it } from 'vitest'
import { dateOfBirthGap, formatDateOfBirth } from './date-of-birth-label'

const DATE = '1990-05-04'
const STAMP = '2026-01-02T00:00:00Z'

describe('dateOfBirthGap', () => {
  it.each([
    ['student', null, null, 'No date of birth'],
    ['student', DATE, null, 'Not confirmed'],
    ['student', DATE, STAMP, null],
    ['instructor', null, null, null],
    ['admin', null, null, null],
  ])('role %s, date %s, stamp %s: %s', (role, dateOfBirth, confirmedAt, expected) => {
    expect(dateOfBirthGap({ role, dateOfBirth, confirmedAt })).toBe(expected)
  })
})

describe('formatDateOfBirth', () => {
  it('shows the calendar day as stored', () => {
    expect(formatDateOfBirth(DATE)).toBe('04 May 1990')
  })
})
