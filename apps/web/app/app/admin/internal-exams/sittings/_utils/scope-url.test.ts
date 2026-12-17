import { describe, expect, it } from 'vitest'
import { sittingListScope } from './scope-url'

describe('sittingListScope', () => {
  it.each([
    ['scheduled', false, 'upcoming'],
    ['open', false, 'open'],
    ['closed', false, 'past'],
    ['cancelled', false, 'cancelled'],
    ['scheduled', true, 'cancelled'],
    ['open', true, 'past'],
  ] as const)('lists a %s sitting (day ended: %s) under %s', (status, dayEnded, scope) => {
    expect(sittingListScope(status, dayEnded)).toBe(scope)
  })
})
