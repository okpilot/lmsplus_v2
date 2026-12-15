import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SESSION_ID = '00000000-0000-4000-a000-0000000000a1'
const { mockGetId, mockRedirect } = vi.hoisted(() => ({
  mockGetId: vi.fn(),
  mockRedirect: vi.fn(),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({}),
}))
vi.mock('@/lib/queries/live-internal-exam', () => ({ getLiveInternalExamId: mockGetId }))
vi.mock('next/navigation', () => ({ redirect: mockRedirect }))
vi.mock('@/lib/auth/require-auth-user', () => ({
  requireAuthUser: async () => ({ id: 'u1', email: null }),
}))
vi.mock('../_components/sign-out-button', () => ({
  SignOutButton: () => <button type="button">Sign out</button>,
}))

import ExamRunningPage from './page'

describe('ExamRunningPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRedirect.mockImplementation((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`)
    })
  })

  it('tells the student an exam is running and shows how to get help', async () => {
    mockGetId.mockResolvedValue(SESSION_ID)

    render(await ExamRunningPage())

    expect(screen.getByText('You have an exam running.')).toBeInTheDocument()
    expect(
      screen.getByText('If the exam does not open, contact your invigilator.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  })

  it('links the Return to exam button to the live exam session', async () => {
    mockGetId.mockResolvedValue(SESSION_ID)

    render(await ExamRunningPage())

    const control = screen.getByRole('link', { name: 'Return to exam' })
    expect(control.getAttribute('href')).toBe(`/app/quiz/session/${SESSION_ID}`)
  })

  it('passes an AbortSignal to the lookup', async () => {
    mockGetId.mockResolvedValue(SESSION_ID)

    await ExamRunningPage()

    expect(mockGetId.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal)
  })

  it('redirects to the dashboard when no exam is live', async () => {
    mockGetId.mockResolvedValue(null)

    await expect(ExamRunningPage()).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(mockRedirect).toHaveBeenCalledWith('/app/dashboard')
  })

  it('throws when the lookup fails', async () => {
    mockGetId.mockRejectedValue(new Error('Failed to check the live exam'))

    await expect(ExamRunningPage()).rejects.toThrow('Failed to check the live exam')
    expect(mockRedirect).not.toHaveBeenCalled()
  })
})
