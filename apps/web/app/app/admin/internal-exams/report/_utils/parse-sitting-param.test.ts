import { describe, expect, it } from 'vitest'
import { parseSittingParam } from './parse-sitting-param'

const ID = '11111111-2222-4333-8444-555555555555'

describe('parseSittingParam', () => {
  it('returns a valid uuid', () => {
    expect(parseSittingParam(ID)).toBe(ID)
  })

  it.each([undefined, '', 'sit-1', `${ID}/../x`, ['a', 'b'], [ID, ID], [ID]])(
    'returns undefined for %j',
    (value) => {
      expect(parseSittingParam(value)).toBeUndefined()
    },
  )
})
