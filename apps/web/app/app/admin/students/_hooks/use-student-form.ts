'use client'

import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import {
  buildStudentPayload,
  canSubmitStudent,
  type StudentFormValues,
} from '../_components/student-form-payload'
import { createStudent } from '../actions/create-student'
import { updateStudent } from '../actions/update-student'
import type { StudentRow } from '../types'
import { useCompleteDate } from './use-complete-date'

type CreatedStudent = { id: string; email: string; fullName: string }

type Options = {
  student: StudentRow | undefined
  open: boolean
  onClose: () => void
}

function initialValues(student: StudentRow | undefined): StudentFormValues {
  return {
    email: student?.email ?? '',
    fullName: student?.full_name ?? '',
    role: student?.role ?? 'student',
    courseIds: student?.course_ids ?? [],
    dateOfBirth: student?.date_of_birth ?? '',
    dateOfBirthEdited: false,
  }
}

async function saveEdit(payload: ReturnType<typeof buildStudentPayload>, onClose: () => void) {
  const result = await updateStudent(payload)
  if (!result.success) {
    toast.error(result.error)
    return
  }
  toast.success('Student updated')
  onClose()
}

/** Values and submit of the staff form for a person. Opening the dialog resets both. */
export function useStudentForm({ student, open, onClose }: Options) {
  const [isPending, startTransition] = useTransition()
  const [values, setValues] = useState(() => initialValues(student))
  const [createdStudent, setCreatedStudent] = useState<CreatedStudent | null>(null)

  const { input: dateOfBirthInput, check, clear } = useCompleteDate()

  useEffect(() => {
    if (!open) return
    clear()
    setValues(initialValues(student))
    setCreatedStudent(null)
  }, [open, student, clear])

  const payload = buildStudentPayload({ ...values, student })

  async function saveNew() {
    const result = await createStudent(payload)
    if (!result.success) {
      toast.error(result.error)
      return
    }
    if (result.coursesSaved === false) {
      toast.error('Student created, but courses were not saved. Edit the student to set them.')
    }
    setCreatedStudent({ id: result.id, email: values.email, fullName: values.fullName })
  }

  function change(part: Partial<StudentFormValues>) {
    if ('dateOfBirth' in part || 'role' in part) clear()
    setValues((v) => ({ ...v, ...part }))
  }

  function submit() {
    if (!check()) return
    startTransition(async () => {
      try {
        await (student ? saveEdit(payload, onClose) : saveNew())
      } catch {
        toast.error('Service error. Please try again.')
      }
    })
  }

  return {
    values,
    change,
    dateOfBirthInput,
    isPending,
    createdStudent,
    canSubmit: canSubmitStudent(payload, !!student),
    submit,
  }
}
