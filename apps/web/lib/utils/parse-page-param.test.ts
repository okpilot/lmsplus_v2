import { describe, expect, it } from 'vitest'
import { parsePageParam } from './parse-page-param'

const MAX_PAGE = 1_000_000

describe('parsePageParam', () => {
  it('returns the parsed integer for a valid numeric string', () => {
    expect(parsePageParam('3')).toBe(3)
  })

  it('returns 1 for "0" (below minimum)', () => {
    expect(parsePageParam('0')).toBe(1)
  })

  it('returns 1 for a negative number string', () => {
    expect(parsePageParam('-1')).toBe(1)
  })

  it('truncates a float string to its integer part', () => {
    expect(parsePageParam('2.5')).toBe(2)
  })

  it('returns 1 for undefined', () => {
    expect(parsePageParam(undefined)).toBe(1)
  })

  it('returns 1 for string array input', () => {
    expect(parsePageParam(['2'])).toBe(1)
  })

  it('returns 1 for a non-numeric string (NaN result)', () => {
    expect(parsePageParam('abc')).toBe(1)
  })

  it('returns 1 for an empty string', () => {
    expect(parsePageParam('')).toBe(1)
  })

  it('returns 1 for page "1"', () => {
    expect(parsePageParam('1')).toBe(1)
  })

  it('returns the correct value for large page numbers', () => {
    expect(parsePageParam('999')).toBe(999)
  })

  it('keeps MAX_PAGE', () => {
    expect(parsePageParam(String(MAX_PAGE))).toBe(MAX_PAGE)
  })

  it('caps a page above MAX_PAGE', () => {
    expect(parsePageParam(String(MAX_PAGE + 1))).toBe(MAX_PAGE)
    expect(parsePageParam('9007199254740991')).toBe(MAX_PAGE)
    expect(parsePageParam('1000000000000000000000')).toBe(MAX_PAGE)
  })

  it('reads exponent notation as its leading integer', () => {
    expect(parsePageParam('1e21')).toBe(1)
  })
})
