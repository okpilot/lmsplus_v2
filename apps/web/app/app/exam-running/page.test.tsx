import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SESSION_ID = '00000000-0000-4000-a000-0000000000a1'
const { mockRpc, mockRedirect } = vi.hoisted(() => ({ mockRpc: vi.fn(), mockRedirect: vi.fn() }))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({ rpc: mockRpc }),
}))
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
    mockRpc.mockResolvedValue({ data: [{ session_id: SESSION_ID }], error: null })

    render(await ExamRunningPage())

    expect(screen.getByText('You have an exam running.')).toBeInTheDocument()
    expect(
      screen.getByText('If the exam does not open, contact your invigilator.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  })

  it('links the Return to exam button to the live exam session', async () => {
    mockRpc.mockResolvedValue({ data: [{ session_id: SESSION_ID }], error: null })

    render(await ExamRunningPage())

    const control = screen.getByRole('link', { name: 'Return to exam' })
    expect(control.getAttribute('href')).toBe(`/app/quiz/session/${SESSION_ID}`)
  })

  it('redirects to the dashboard when no exam is live', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })

    await expect(ExamRunningPage()).rejects.toThrow('NEXT_REDIRECT:/app/dashboard')
    expect(mockRedirect).toHaveBeenCalledWith('/app/dashboard')
  })
})
