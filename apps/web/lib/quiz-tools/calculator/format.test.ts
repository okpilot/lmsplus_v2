import { describe, expect, it } from 'vitest'
import { formatDms, formatNumber, isLongResult } from './format'

describe('formatNumber', () => {
  it.each([
    [1 / 3, '0.3333333333'],
    [2 / 3, '0.6666666667'],
    [0.1 + 0.2, '0.3'],
    [100, '100'],
    [-5, '-5'],
    [0, '0'],
    [-0, '0'],
    [Math.PI, '3.141592654'],
    [123456.789, '123456.789'],
    [9999999999, '9999999999'],
    [9999999999.5, '1×10^10'],
    [1e10, '1×10^10'],
    [12345678901, '1.23456789×10^10'],
    [1e-9, '0.000000001'],
    [1e-10, '1×10^-10'],
    [-2.5e-12, '-2.5×10^-12'],
    [1.234e-7, '0.0000001234'],
    [1.5e99, '1.5×10^99'],
    [1.5e12, '1.5×10^12'],
    [1.234e-10, '1.234×10^-10'],
  ])('formats %s as %s', (value, expected) => {
    expect(formatNumber(value)).toBe(expected)
  })
})

describe('formatDms', () => {
  it.each([
    [51.5 + 15 / 3600, `51°30'15"`],
    [12.345, `12°20'42"`],
    [52.25, `52°15'0"`],
    [0, `0°0'0"`],
    [-0.5, `-0°30'0"`],
    [0.0041666667, `0°0'15"`],
    [0.001, `0°0'3.6"`],
    [1.9999999, `2°0'0"`],
    [10.50027778, `10°30'1"`],
    [-1e-9, `0°0'0"`],
    [-0, `0°0'0"`],
  ])('formats %s as %s', (value, expected) => {
    expect(formatDms(value)).toBe(expected)
  })

  it('uses plain number format from 1e9 and keeps degrees-minutes-seconds below it', () => {
    expect(formatDms(1e9)).toBe(formatNumber(1e9))
    expect(formatDms(999999999)).toBe(`999999999°0'0"`)
  })

  it('falls back to plain number format for huge values', () => {
    expect(formatDms(1e99)).toBe('1×10^99')
  })
})

describe('isLongResult', () => {
  it.each([
    ['8.64197523×10^11', true],
    ['0.000000003333333333', true],
    ['-0.000000003333333333', true],
    ['123456789012', false],
    ['5', false],
  ])('classifies %s as long: %s', (text, expected) => {
    expect(isLongResult(text)).toBe(expected)
  })
})
