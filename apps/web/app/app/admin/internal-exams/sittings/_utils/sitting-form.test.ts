import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }))
vi.mock('../actions/create-sitting', () => ({ createSitting: m.create }))
vi.mock('../actions/update-sitting', () => ({ updateSitting: m.update }))

import { defaultWhen, persist, toIsoOrNull } from './sitting-form'

const SID = '00000000-0000-4000-a000-0000000000a1'
const INV = '00000000-0000-4000-a000-0000000000b1'
const INV2 = '00000000-0000-4000-a000-0000000000b2'
const sitting = {
  id: SID,
  status: 'scheduled',
  scheduledAt: '2026-11-20T09:30:00.000Z',
  mode: 'remote',
  invigilatorId: INV,
} as never
const values = {
  when: '2026-11-20T09:30',
  mode: 'remote',
  invigilatorId: INV,
} as const

beforeEach(() => vi.resetAllMocks())

describe('defaultWhen', () => {
  it.each([
    ['the next day', '2026-11-20T00:00:00.000Z', '2026-11-21T09:00'],
    ['over the month and year boundary', '2026-12-31T23:30:00.000Z', '2027-01-01T09:00'],
  ])("is 09:00 UTC of %s after the server's time", (_what, now, expected) => {
    vi.useFakeTimers({ now: new Date('2030-06-15T12:00:00.000Z'), toFake: ['Date'] })
    try {
      expect(defaultWhen(Date.parse(now))).toBe(expected)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('toIsoOrNull', () => {
  it('converts a valid input and returns null for garbage', () => {
    expect(toIsoOrNull('2026-11-21T10:00')).toBe('2026-11-21T10:00:00.000Z')
    expect(toIsoOrNull('')).toBeNull()
  })
})

describe('persist', () => {
  it('creates and returns the new id', async () => {
    m.create.mockResolvedValue({ success: true, sittingId: SID })
    const iso = '2026-11-21T10:00:00.000Z'
    expect(await persist(undefined, iso, values)).toEqual({ id: SID })
    expect(m.create).toHaveBeenCalledWith({ scheduledAt: iso, mode: 'remote', invigilatorId: INV })
  })

  it('returns the create error', async () => {
    m.create.mockResolvedValue({ success: false, error: 'nope' })
    expect(await persist(undefined, '2026-11-21T10:00:00.000Z', values)).toEqual({ error: 'nope' })
  })

  it('returns id null without calling update when nothing changed', async () => {
    expect(await persist(sitting, '2026-11-20T09:30:00.000Z', values)).toEqual({ id: null })
    expect(m.update).not.toHaveBeenCalled()
  })

  it('updates only the changed field', async () => {
    m.update.mockResolvedValue({ success: true })
    expect(
      await persist(sitting, '2026-11-20T09:30:00.000Z', { ...values, invigilatorId: INV2 }),
    ).toEqual({ id: SID })
    expect(m.update).toHaveBeenCalledWith({ sittingId: SID, invigilatorId: INV2 })
  })

  it('returns the update error', async () => {
    m.update.mockResolvedValue({ success: false, error: 'bad' })
    expect(
      await persist(sitting, '2026-11-20T09:30:00.000Z', { ...values, invigilatorId: INV2 }),
    ).toEqual({ error: 'bad' })
  })
})
