import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockVerify, mockConsent, mockProfile, mockUpdate, mockResult } = vi.hoisted(() => ({
  mockVerify: vi.fn(),
  mockConsent: vi.fn(),
  mockProfile: vi.fn(),
  mockUpdate: vi.fn(),
  mockResult: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth/verify-session-user', () => ({ verifySessionUser: mockVerify }))
vi.mock('@/lib/auth/get-caller-profile', () => ({ getCallerProfile: mockProfile }))
vi.mock('@/lib/consent/check-consent', () => ({ checkConsentStatus: mockConsent }))
vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({ from: () => ({ update: mockUpdate }) }),
}))

import { confirmIdentity } from './confirm-identity'

const DATE = '1990-05-04'
const SERVER_NOW = Date.parse('2026-12-23T09:05:00Z')
const NOT_SAVED = 'Your changes were not saved. Check them and try again.'
const SAVE_FAULT = 'Your changes were not saved. Your text is still here. Try again.'

afterEach(() => {
  vi.useRealTimers()
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ now: SERVER_NOW, toFake: ['Date'] })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mockVerify.mockResolvedValue({ id: 'u1' })
  mockConsent.mockResolvedValue('satisfied')
  mockProfile.mockResolvedValue({ data: { full_name: 'Ada' }, error: null })
  mockResult.mockResolvedValue({ data: [{ id: 'u1' }], error: null })
  mockUpdate.mockReturnValue({ eq: () => ({ select: mockResult }) })
})

describe('confirmIdentity', () => {
  it('stores the typed name in place of a stored one', async () => {
    expect(await confirmIdentity({ dateOfBirth: DATE, fullName: 'Other' })).toEqual({
      success: true,
      savedAt: SERVER_NOW,
    })
    expect(mockUpdate).toHaveBeenCalledWith({ full_name: 'Other', date_of_birth: DATE })
  })

  it('stores the date only, when no name is typed and one is stored', async () => {
    expect(await confirmIdentity({ dateOfBirth: DATE })).toEqual({
      success: true,
      savedAt: SERVER_NOW,
    })
    expect(mockUpdate).toHaveBeenCalledWith({ date_of_birth: DATE })
  })

  it('stores the typed name too, when none is stored', async () => {
    mockProfile.mockResolvedValue({ data: { full_name: ' ' }, error: null })
    await confirmIdentity({ dateOfBirth: DATE, fullName: ' Ada ' })
    expect(mockUpdate).toHaveBeenCalledWith({ full_name: 'Ada', date_of_birth: DATE })
  })

  it('writes nothing without a sign-in', async () => {
    mockVerify.mockResolvedValue(null)
    expect(await confirmIdentity({ dateOfBirth: DATE })).toEqual({
      success: false,
      error: 'Your sign-in has expired. Please sign in again.',
    })
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('writes nothing before the person accepts the documents', async () => {
    mockConsent.mockResolvedValue('required')
    expect(await confirmIdentity({ dateOfBirth: DATE })).toEqual({
      success: false,
      error: 'Accept the terms and the privacy notice first. Reload this page to open them.',
    })
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('refuses a date that is not possible before it asks who the caller is', async () => {
    expect(await confirmIdentity({ dateOfBirth: '1899-12-31' })).toEqual({
      success: false,
      error: 'Enter a date from 1 January 1900 to today.',
    })
    expect(mockVerify).not.toHaveBeenCalled()
  })

  it('asks for a name when none is stored and none is typed', async () => {
    mockProfile.mockResolvedValue({ data: { full_name: null }, error: null })
    expect(await confirmIdentity({ dateOfBirth: DATE })).toEqual({
      success: false,
      error: 'Name is required',
    })
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it.each([
    [
      'during an exam',
      { data: null, error: { message: 'live_exam_in_progress' } },
      'You can do this after your exam.',
    ],
    [
      'when the database refuses the input',
      { data: null, error: { message: 'invalid_input' } },
      NOT_SAVED,
    ],
    ['on another database error', { data: null, error: { message: 'boom' } }, SAVE_FAULT],
    ['when no row changes', { data: [], error: null }, SAVE_FAULT],
  ])('gives the reason %s', async (_when, result, error) => {
    mockResult.mockResolvedValue(result)
    expect(await confirmIdentity({ dateOfBirth: DATE })).toEqual({ success: false, error })
  })

  it.each([
    ['cannot be read', { data: null, error: { message: 'boom' } }],
    ['is not live', { data: null, error: null }],
  ])('reports a fault and writes nothing when the profile %s', async (_when, profile) => {
    mockProfile.mockResolvedValue(profile)
    expect(await confirmIdentity({ dateOfBirth: DATE })).toEqual({
      success: false,
      error: SAVE_FAULT,
    })
    expect(mockUpdate).not.toHaveBeenCalled()
  })
})
