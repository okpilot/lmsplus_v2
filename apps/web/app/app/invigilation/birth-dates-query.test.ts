import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())
const mockNotFound = vi.hoisted(() => vi.fn())
const mockRedirect = vi.hoisted(() => vi.fn())

vi.mock('./staff-or-load-failure', () => ({ staffOrLoadFailure: mockStaff }))
vi.mock('next/navigation', () => ({ notFound: mockNotFound, redirect: mockRedirect }))

import { getSittingBirthDates } from './birth-dates-query'
import { LoadFailure } from './load-failure'

const SID = '00000000-0000-4000-a000-0000000000a1'
const STAMP = '2026-01-02T00:00:00+00:00'

const person = (
  user_id: string,
  role: string,
  date_of_birth: string | null,
  date_of_birth_confirmed_at: string | null,
) => ({ user_id, role, date_of_birth, date_of_birth_confirmed_at })

const refuse = (message: string) => mockRpc.mockResolvedValue({ data: null, error: { message } })

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mockStaff.mockResolvedValue({ supabase: { rpc: mockRpc }, organizationId: 'o', userId: 'u' })
  mockNotFound.mockImplementation(() => {
    throw new Error('NEXT_NOT_FOUND')
  })
  mockRedirect.mockImplementation((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`)
  })
})

describe('the dates of birth of a sitting', () => {
  it('gives the text of each person, and none for a staff member without a date', async () => {
    mockRpc.mockResolvedValue({
      data: [
        person('u-1', 'student', '1990-05-04', STAMP),
        person('u-2', 'student', '1990-05-04', null),
        person('u-3', 'student', null, null),
        person('u-4', 'instructor', null, null),
      ],
      error: null,
    })

    const dates = await getSittingBirthDates(SID)

    expect(mockRpc).toHaveBeenCalledWith('get_sitting_birth_dates', { p_sitting_id: SID })
    expect([...dates]).toEqual([
      ['u-1', 'Date of birth: 04 May 1990'],
      ['u-2', 'Date of birth: 04 May 1990 · Not confirmed'],
      ['u-3', 'No date of birth'],
      ['u-4', null],
    ])
  })

  it.each([
    ['sitting_not_found', 'NEXT_NOT_FOUND'],
    ['not_staff', 'NEXT_REDIRECT:/app/dashboard'],
    ['not_authenticated', 'NEXT_REDIRECT:/'],
  ])('leaves the page on %s', async (token, outcome) => {
    refuse(token)

    await expect(getSittingBirthDates(SID)).rejects.toThrow(new RegExp(`^${outcome}$`))
  })

  it('reports any other error as a failed read without its raw text', async () => {
    refuse('pg: secret detail')

    const err = await getSittingBirthDates(SID).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(LoadFailure)
    expect((err as Error).message).not.toContain('secret')
  })
})
