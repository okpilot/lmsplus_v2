import { describe, expect, it } from 'vitest'
import { dateOfBirthGap, dateOfBirthText, formatDateOfBirth } from './date-of-birth-label'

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

describe('dateOfBirthText', () => {
  it.each([
    ['a confirmed date', 'student', DATE, STAMP, 'Date of birth: 04 May 1990'],
    ['a date not confirmed', 'student', DATE, null, 'Date of birth: 04 May 1990 · Not confirmed'],
    ['no stored date', 'student', null, null, 'No date of birth'],
    ['an instructor without a date', 'instructor', null, null, null],
    ['an admin without a date', 'admin', null, null, null],
  ])('gives the text for %s', (_what, role, dateOfBirth, confirmedAt, expected) => {
    expect(dateOfBirthText).toBeTypeOf('function')
    expect(dateOfBirthText({ role, dateOfBirth, confirmedAt })).toBe(expected)
  })
})
