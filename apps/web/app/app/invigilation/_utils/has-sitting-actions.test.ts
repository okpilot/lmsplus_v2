import { describe, expect, it } from 'vitest'
import { hasSittingActions } from './has-sitting-actions'

describe('hasSittingActions', () => {
  it.each([
    ['scheduled', true],
    ['open', true],
    ['closed', false],
    ['cancelled', false],
  ] as const)('%s -> %s', (status, expected) => {
    expect(hasSittingActions(status)).toBe(expected)
  })
})
