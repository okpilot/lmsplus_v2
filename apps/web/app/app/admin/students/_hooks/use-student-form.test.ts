import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { startServerClock } from '@/lib/server-clock.testkit'
import type { StudentRow } from '../types'
import { useStudentForm } from './use-student-form'

vi.mock('../actions/create-student', () => ({ createStudent: vi.fn() }))
vi.mock('../actions/update-student', () => ({ updateStudent: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { toast } from 'sonner'
import { updateStudent } from '../actions/update-student'

const PPL = '00000000-0000-4000-a000-0000000000a1'
const RT = '00000000-0000-4000-a000-0000000000b2'

const STUDENT: StudentRow = {
  id: '00000000-0000-4000-a000-000000000001',
  email: 'alice@example.com',
  full_name: 'Alice Example',
  role: 'student',
  organization_id: 'org-1',
  last_active_at: null,
  created_at: '2026-01-01T00:00:00.000Z',
  deleted_at: null,
  login_instructions_sent_at: null,
  temp_password_expires_at: null,
  date_of_birth: '1990-05-04',
  date_of_birth_confirmed_at: '2026-01-02T00:00:00.000Z',
  course_ids: [PPL],
  group_ids: [],
}

const COURSE_REFUSAL = {
  success: false as const,
  error: 'Student updated, but courses were not saved: boom',
}

const failures = [
  ['a course error', () => vi.mocked(updateStudent).mockResolvedValueOnce(COURSE_REFUSAL)],
  ['a lost answer', () => vi.mocked(updateStudent).mockRejectedValueOnce(new Error('answer lost'))],
] as const

function openForm() {
  return renderHook(({ open }) => useStudentForm({ student: STUDENT, open, onClose: () => {} }), {
    initialProps: { open: true },
  })
}

type Form = ReturnType<typeof openForm>['result']
type Change = Parameters<ReturnType<typeof useStudentForm>['change']>[0]

const type = (form: Form, part: Change) => act(() => form.current.change(part))
const submit = (form: Form) => act(async () => form.current.submit())
const sent = (call: number) =>
  vi.mocked(updateStudent).mock.calls[call]?.[0] as
    | { full_name?: string; date_of_birth?: string; course_ids?: string[] }
    | undefined

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(updateStudent).mockResolvedValue({ success: true })
})

describe('a staff correction after a save that did not succeed', () => {
  it.each(failures)('sends the old name, date and courses again after %s', async (_what, fail) => {
    fail()
    const { result } = openForm()
    type(result, { fullName: 'Alice Changed' })
    type(result, { dateOfBirth: '1991-06-07', dateOfBirthEdited: true })
    type(result, { courseIds: [RT] })
    await submit(result)
    expect(toast.error).toHaveBeenCalledTimes(1)

    type(result, { fullName: 'Alice Example' })
    type(result, { dateOfBirth: '1990-05-04', dateOfBirthEdited: true })
    type(result, { courseIds: [PPL] })
    await submit(result)

    expect(sent(1)).toMatchObject({
      full_name: 'Alice Example',
      date_of_birth: '1990-05-04',
      course_ids: [PPL],
    })
  })

  it('keeps a value out that the failed save did not hold', async () => {
    vi.mocked(updateStudent).mockResolvedValueOnce(COURSE_REFUSAL)
    const { result } = openForm()
    type(result, { fullName: 'Alice Changed' })
    type(result, { courseIds: [RT] })
    await submit(result)

    type(result, { fullName: 'Alice Example' })
    type(result, { courseIds: [PPL] })
    await submit(result)

    expect(sent(1)).toMatchObject({ full_name: 'Alice Example', course_ids: [PPL] })
    expect(sent(1)?.date_of_birth).toBeUndefined()
  })

  it('sends an unchanged name in the same dialog, and not after a new opening', async () => {
    vi.mocked(updateStudent).mockResolvedValueOnce(COURSE_REFUSAL)
    const { result, rerender } = openForm()
    type(result, { fullName: 'Alice Changed' })
    await submit(result)
    type(result, { fullName: 'Alice Example' })
    await submit(result)
    expect(sent(1)?.full_name).toBe('Alice Example')

    rerender({ open: false })
    rerender({ open: true })
    await submit(result)

    expect(sent(2)?.full_name).toBeUndefined()
  })

  it('leaves an unchanged name out after a submit that a half-typed date stopped', async () => {
    const { result } = openForm()
    const field = { validity: { badInput: true }, focus: () => {} }
    result.current.dateOfBirthInput.ref.current = field as unknown as HTMLInputElement
    type(result, { fullName: 'Alice Changed' })
    await submit(result)
    expect(updateStudent).not.toHaveBeenCalled()

    field.validity.badInput = false
    type(result, { fullName: 'Alice Example' })
    await submit(result)

    expect(sent(0)).toEqual(expect.objectContaining({ id: STUDENT.id, full_name: undefined }))
  })
})

describe('a date of birth in the staff form', () => {
  it("is refused after the server's today, also when the browser's clock is ahead", async () => {
    vi.useFakeTimers({ now: new Date('2026-10-01T12:00:00Z') })
    try {
      let down = false
      await startServerClock(undefined, () => down)
      down = true
      vi.setSystemTime(new Date('2026-10-02T12:00:00Z'))
      const { result } = openForm()

      type(result, { dateOfBirth: '2026-10-01', dateOfBirthEdited: true })
      expect(result.current.canSubmit).toBe(true)
      type(result, { dateOfBirth: '2026-10-02', dateOfBirthEdited: true })
      expect(result.current.canSubmit).toBe(false)
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })
})
