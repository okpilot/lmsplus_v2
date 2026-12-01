import { describe, expect, it } from 'vitest'
import { INVIGILATION_DESCRIPTION } from './description'

describe('INVIGILATION_DESCRIPTION', () => {
  it('describes each staff role', () => {
    expect(INVIGILATION_DESCRIPTION.admin).toBe('All sittings in your organization.')
    expect(INVIGILATION_DESCRIPTION.instructor).toBe('Sittings assigned to you.')
  })
})
