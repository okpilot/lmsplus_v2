import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SESSION_ID = '00000000-0000-4000-a000-0000000000a1'
const { mockGetState, mockRedirect, mockRpc } = vi.hoisted(() => ({
  mockGetState: vi.fn(),
  mockRedirect: vi.fn(),
  mockRpc: vi.fn(),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({ rpc: mockRpc }),
}))
vi.mock('@/lib/queries/live-internal-exam', () => ({ getLiveInternalExamState: mockGetState }))
vi.mock('next/navigation', () => ({ redirect: mockRedirect }))
vi.mock('@/lib/auth/require-auth-user', () => ({
  requireAuthUser: async () => ({ id: 'u1', email: null }),
}))
vi.mock('../_components/sign-out-button', () => ({
  SignOutButton: () => <button type="button">Sign out</button>,
}))

import ExamRunningPage from './page'

const running = { sessionId: SESSION_ID, overdue: false }
const overdue = { sessionId: SESSION_ID, overdue: true }

describe('ExamRunningPage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockRedirect.mockImplementation((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`)
    })
  })

  it('tells the student an exam is running and shows how to get help', async () => {
    mockGetState.mockResolvedValue(running)

    render(await ExamRunningPage())

    expect(screen.getByText('You have an exam running.')).toBeInTheDocument()
    expect(
      screen.getByText('If the exam does not open, contact your invigilator.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  })

  it('links the Return to exam button to the live exam session', async () => {
    mockGetState.mockResolvedValue(running)

    render(await ExamRunningPage())

    const control = screen.getByRole('link', { name: 'Return to exam' })
    expect(control.getAttribute('href')).toBe(`/app/quiz/session/${SESSION_ID}`)
  })

  it('passes an AbortSignal to the lookup', async () => {
    mockGetState.mockResolvedValue(running)

    await ExamRunningPage()

    expect(mockGetState.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal)
  })

  it('looks up the live exam of the signed-in student', async () => {
    mockGetState.mockResolvedValue(running)

    await ExamRunningPage()

    expect(mockGetState.mock.calls[0]?.[2]).toBe('u1')
    expect(mockGetState.mock.calls[0]?.[1]).toBeInstanceOf(AbortSignal)
  })

  it('redirects to the dashboard when no exam is live', async () => {
    mockGetState.mockResolvedValue(null)

    await expect(ExamRunningPage()).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(mockRedirect).toHaveBeenCalledWith('/app/dashboard')
  })

  it('throws when the lookup fails', async () => {
    mockGetState.mockRejectedValue(new Error('Failed to check the live exam'))

    await expect(ExamRunningPage()).rejects.toThrow('Failed to check the live exam')
    expect(mockRedirect).not.toHaveBeenCalled()
  })

  describe('#2207: overdue attempt', () => {
    it('offers to show the result when the exam time is over', async () => {
      mockGetState.mockResolvedValue(overdue)

      const { container } = render(await ExamRunningPage())

      expect(screen.getByText('Your exam time is over.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Show my result' })).toBeInTheDocument()
      const form = container.querySelector('form')
      expect(form?.querySelector(`input[value="${SESSION_ID}"]`)).not.toBeNull()
    })

    it('does not send the student back into an exam whose time is over', async () => {
      mockGetState.mockResolvedValue(overdue)

      render(await ExamRunningPage())

      expect(screen.queryByRole('link', { name: 'Return to exam' })).toBeNull()
      expect(screen.queryByText(/If the exam does not open/)).toBeNull()
    })

    it('does not write while rendering an overdue attempt', async () => {
      mockGetState.mockResolvedValue(overdue)

      render(await ExamRunningPage())

      expect(mockRpc).not.toHaveBeenCalledWith('complete_overdue_exam_session', expect.anything())
      expect(mockRedirect).not.toHaveBeenCalled()
    })

    it('shows no result button while the exam is still within its time', async () => {
      mockGetState.mockResolvedValue(running)

      render(await ExamRunningPage())

      expect(screen.queryByRole('button', { name: 'Show my result' })).toBeNull()
      expect(screen.getByText('You have an exam running.')).toBeInTheDocument()
    })
  })
})
