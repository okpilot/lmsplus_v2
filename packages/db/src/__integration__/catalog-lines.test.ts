import { beforeEach, describe, expect, it, vi } from 'vitest'
import { linesOfEach, listMismatches, quoted } from './catalog-lines'
import { psql } from './psql'

vi.mock('./psql', () => ({ psql: vi.fn() }))

beforeEach(() => {
  vi.resetAllMocks()
})

describe('lines of each query text', () => {
  it('are sorted, kept apart for each text, and free of blank lines', () => {
    vi.mocked(psql).mockReturnValue({
      out: 'b\na\n=== next ===\n\n=== next ===\nc',
      err: '',
    })

    expect(linesOfEach('SELECT 1;', 'SELECT 2;', 'SELECT 3;')).toEqual([['a', 'b'], [], ['c']])
  })

  it('are read in one transaction that is taken back', () => {
    vi.mocked(psql).mockReturnValue({ out: '', err: '' })

    linesOfEach('SELECT 1;', 'SELECT 2;')

    expect(vi.mocked(psql).mock.calls[0]?.[0].trim()).toMatch(
      /^BEGIN;[\s\S]*SELECT 1;[\s\S]*SELECT 2;\nROLLBACK;$/,
    )
  })

  it('are not given when the database reports an error, also after part of the output', () => {
    vi.mocked(psql).mockReturnValue({ out: 'a', err: 'ERROR: canceling statement' })

    expect(() => linesOfEach('SELECT 1;')).toThrow(
      'catalog query failed: ERROR: canceling statement',
    )
  })
})

describe('differences from a list', () => {
  it('name each new line and each listed line that is gone', () => {
    expect(listMismatches(['kept', 'new'], ['kept', 'old'])).toEqual([
      'not on the list: new',
      'on the list, but gone: old',
    ])
  })

  it('are none when the lines and the list are the same', () => {
    expect(listMismatches(['a', 'b'], ['b', 'a'])).toEqual([])
  })
})

describe('a text in a query', () => {
  it('has each quote mark doubled', () => {
    expect(quoted("mode = 'exam'")).toBe("'mode = ''exam'''")
  })
})
