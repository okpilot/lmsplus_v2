import type { Browser } from '@playwright/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key'
})

import { signInAsInstructor } from './instructor-sign-in'
import { INSTRUCTOR_TEST_EMAIL, INSTRUCTOR_TEST_PASSWORD } from './instructor-supabase'

const fill = vi.fn()
const click = vi.fn()
const goto = vi.fn()
const waitForURL = vi.fn()
const getByLabel = vi.fn()
const getByRole = vi.fn()
const page = { goto, getByLabel, getByRole, waitForURL }
const newContext = vi.fn()
const browser = { newContext } as unknown as Browser

beforeEach(() => {
  vi.resetAllMocks()
  getByLabel.mockReturnValue({ fill })
  getByRole.mockReturnValue({ click })
  newContext.mockResolvedValue({ newPage: vi.fn().mockResolvedValue(page) })
})

describe('signInAsInstructor', () => {
  it('signs in from a fresh empty storage state and returns the page', async () => {
    const result = await signInAsInstructor(browser)

    expect(newContext).toHaveBeenCalledWith({ storageState: { cookies: [], origins: [] } })
    expect(goto).toHaveBeenCalledWith('/')
    expect(getByLabel).toHaveBeenCalledWith('Email address')
    expect(getByLabel).toHaveBeenCalledWith('Password', { exact: true })
    expect(fill).toHaveBeenCalledWith(INSTRUCTOR_TEST_EMAIL)
    expect(fill).toHaveBeenCalledWith(INSTRUCTOR_TEST_PASSWORD)
    expect(getByRole).toHaveBeenCalledWith('button', { name: 'Sign in' })
    expect(click).toHaveBeenCalled()
    expect(waitForURL).toHaveBeenCalledWith('**/app/invigilation', { timeout: 15_000 })
    expect(result).toBe(page)
  })

  it('propagates a waitForURL rejection', async () => {
    waitForURL.mockRejectedValue(new Error('timeout'))
    await expect(signInAsInstructor(browser)).rejects.toThrow('timeout')
  })
})
