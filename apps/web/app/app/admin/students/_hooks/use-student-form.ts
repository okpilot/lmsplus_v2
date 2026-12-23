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

/** Values and submit of the staff form for a person. Opening the dialog resets both. */
export function useStudentForm({ student, open, onClose }: Options) {
  const [isPending, startTransition] = useTransition()
  const [values, setValues] = useState(() => initialValues(student))
  const [createdStudent, setCreatedStudent] = useState<CreatedStudent | null>(null)

  useEffect(() => {
    if (!open) return
    setValues(initialValues(student))
    setCreatedStudent(null)
  }, [open, student])

  const payload = buildStudentPayload({ ...values, student })

  async function saveEdit() {
    const result = await updateStudent(payload)
    if (!result.success) {
      toast.error(result.error)
      return
    }
    toast.success('Student updated')
    onClose()
  }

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

  function submit() {
    startTransition(async () => {
      try {
        await (student ? saveEdit() : saveNew())
      } catch {
        toast.error('Service error. Please try again.')
      }
    })
  }

  return {
    values,
    change: (part: Partial<StudentFormValues>) => setValues((v) => ({ ...v, ...part })),
    isPending,
    createdStudent,
    canSubmit: canSubmitStudent(payload, !!student),
    submit,
  }
}
