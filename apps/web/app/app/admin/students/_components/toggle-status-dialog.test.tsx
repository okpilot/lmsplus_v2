import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockToggleStudentStatus = vi.hoisted(() => vi.fn())

vi.mock('../actions/toggle-student-status', () => ({
  toggleStudentStatus: mockToggleStudentStatus,
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

import type { StudentRow } from '../types'
import { ToggleStatusDialog } from './toggle-status-dialog'

const STUDENT: StudentRow = {
  id: 'cccccccc-0000-4000-a000-000000000003',
  email: 'jane@example.com',
  full_name: 'Jane Smith',
  role: 'student',
  organization_id: 'org-1',
  last_active_at: null,
  created_at: '2026-01-01T00:00:00Z',
  deleted_at: null,
  login_instructions_sent_at: null,
  temp_password_expires_at: null,
  date_of_birth: '1990-05-04',
  date_of_birth_confirmed_at: '2026-01-02T00:00:00.000Z',
  course_ids: [],
  group_ids: [],
}

beforeEach(() => {
  vi.resetAllMocks()
  mockToggleStudentStatus.mockResolvedValue({ success: true })
})

describe('ToggleStatusDialog', () => {
  it.each([
    { button: 'Deactivate', deletedAt: null, deactivate: true },
    { button: 'Reactivate', deletedAt: '2026-02-01T00:00:00Z', deactivate: false },
  ])('asks for what its "$button" button says', async ({ button, deletedAt, deactivate }) => {
    const student = { ...STUDENT, deleted_at: deletedAt }
    render(<ToggleStatusDialog student={student} open onOpenChange={vi.fn()} />)

    await userEvent.click(screen.getByRole('button', { name: button }))

    await waitFor(() =>
      expect(mockToggleStudentStatus).toHaveBeenCalledWith({ id: STUDENT.id, deactivate }),
    )
  })
})
