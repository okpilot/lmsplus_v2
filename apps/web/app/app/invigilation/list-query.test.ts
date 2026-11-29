import { describe, expect, it } from 'vitest'
import { backHref, listQuery } from './list-query'

describe('listQuery', () => {
  it.each([
    ['today', 1, ''],
    ['past', 2, '?tab=past&page=2'],
    ['upcoming', 1, '?tab=upcoming'],
    ['today', 3, '?page=3'],
  ] as const)('(%s, %i) -> %j', (scope, page, expected) => {
    expect(listQuery(scope, page)).toBe(expected)
  })
})

describe('backHref', () => {
  it.each([
    [{}, '/app/invigilation'],
    [{ tab: 'past', page: '2' }, '/app/invigilation?tab=past&page=2'],
    [{ tab: 'evil', page: '-1' }, '/app/invigilation'],
  ])('%j -> %s', (sp, expected) => {
    expect(backHref(sp)).toBe(expected)
  })
})
