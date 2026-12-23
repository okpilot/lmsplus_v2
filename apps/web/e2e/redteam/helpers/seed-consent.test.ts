import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockRead, mockInsert } = vi.hoisted(() => ({ mockRead: vi.fn(), mockInsert: vi.fn() }))

vi.mock('../../helpers/supabase', () => ({
  getAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: (_c: string, userId: string) => ({ eq: () => mockRead(userId) }) }),
      insert: (rows: unknown) => ({ select: () => mockInsert(rows) }),
    }),
  }),
}))
vi.mock('../../../lib/consent/versions', () => ({
  CURRENT_TOS_VERSION: 'v1',
  CURRENT_PRIVACY_VERSION: 'v2',
}))

import { getAdminClient } from '../../helpers/supabase'
import { seedConsentIfAbsent } from './seed-consent'

const terms = (document_version: string) => ({
  document_type: 'terms_of_service',
  document_version,
})
const notice = (document_version: string) => ({ document_type: 'privacy_policy', document_version })

beforeEach(() => {
  vi.resetAllMocks()
  mockInsert.mockResolvedValue({ data: [{ id: 'a' }, { id: 'b' }], error: null })
})

describe('seedConsentIfAbsent', () => {
  it.each([
    ['no row', []],
    ['the current terms and only an old notice', [terms('v1'), notice('v1')]],
    ['two rows of one document type', [terms('v1'), terms('v2')]],
  ])('seeds the current pair for %s', async (_when, rows) => {
    mockRead.mockResolvedValue({ data: rows, error: null })

    await seedConsentIfAbsent(getAdminClient(), 'user-1')

    expect(mockRead).toHaveBeenCalledWith('user-1')
    expect(mockInsert).toHaveBeenCalledExactlyOnceWith([
      { user_id: 'user-1', ...terms('v1'), accepted: true },
      { user_id: 'user-1', ...notice('v2'), accepted: true },
    ])
  })

  it('does not seed when both current versions are accepted', async () => {
    mockRead.mockResolvedValue({ data: [notice('v1'), notice('v2'), terms('v1')], error: null })

    await seedConsentIfAbsent(getAdminClient(), 'user-1')

    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('throws when the read fails', async () => {
    mockRead.mockResolvedValue({ data: null, error: { message: 'boom' } })

    await expect(seedConsentIfAbsent(getAdminClient(), 'user-1')).rejects.toThrow(
      'user_consents: boom',
    )
    expect(mockInsert).not.toHaveBeenCalled()
  })
})
