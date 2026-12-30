'use client'

import { useCallback, useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { useServerToday } from '@/lib/server-clock'
import {
  baselineAfterSend,
  baselineOf,
  buildStudentPayload,
  canSubmitStudent,
  type StudentFormValues,
} from '../_components/student-form-payload'
import { createStudent } from '../actions/create-student'
import { updateStudent } from '../actions/update-student'
import type { StudentRow } from '../types'
import { useCompleteDate } from './use-complete-date'

type CreatedStudent = { id: string; email: string; fullName: string }

type Payload = ReturnType<typeof buildStudentPayload>

type OnOpen = { onOpen: () => void }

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

async function saveEdit(payload: Payload, onClose: () => void) {
  const result = await updateStudent(payload)
  if (!result.success) {
    toast.error(result.error)
    return
  }
  toast.success('Student updated')
  onClose()
}

async function saveNew(payload: Payload): Promise<string | null> {
  const result = await createStudent(payload)
  if (!result.success) {
    toast.error(result.error)
    return null
  }
  if (result.coursesSaved === false) {
    toast.error('Student created, but courses were not saved. Edit the student to set them.')
  }
  return result.id
}

/** The values of the form and their baseline. Opening the dialog resets both. */
function useFormValues({ student, open, onOpen }: Omit<Options, 'onClose'> & OnOpen) {
  const [values, setValues] = useState(() => initialValues(student))
  const [baseline, setBaseline] = useState(() => baselineOf(student))

  useEffect(() => {
    if (!open) return
    onOpen()
    setValues(initialValues(student))
    setBaseline(baselineOf(student))
  }, [open, student, onOpen])

  const payload = buildStudentPayload({ ...values, student, baseline })
  return {
    values,
    setValues,
    payload,
    markSent: () => setBaseline((known) => baselineAfterSend(known, payload)),
    /** False only when the database is known to hold no date. */
    mayHoldDate: baseline.dateOfBirth !== '',
  }
}

/** Values and submit of the staff form for a person. */
export function useStudentForm({ student, open, onClose }: Options) {
  const [isPending, startTransition] = useTransition()
  const [createdStudent, setCreatedStudent] = useState<CreatedStudent | null>(null)
  const { input: dateOfBirthInput, check, clear } = useCompleteDate()
  const onOpen = useCallback(() => {
    clear()
    setCreatedStudent(null)
  }, [clear])
  const form = useFormValues({ student, open, onOpen })
  const { values, setValues, payload, markSent, mayHoldDate } = form

  function change(part: Partial<StudentFormValues>) {
    if ('dateOfBirth' in part || 'role' in part) clear()
    setValues((v) => ({ ...v, ...part }))
  }

  async function save() {
    if (student) return saveEdit(payload, onClose)
    const id = await saveNew(payload)
    if (id) setCreatedStudent({ id, email: values.email, fullName: values.fullName })
  }

  function submit() {
    if (!check()) return
    markSent()
    startTransition(async () => {
      try {
        await save()
      } catch {
        toast.error('Service error. Please try again.')
      }
    })
  }

  const canSubmit = canSubmitStudent(payload, !!student, useServerToday(open))
  return {
    values,
    change,
    dateOfBirthInput,
    mayHoldDate,
    isPending,
    createdStudent,
    canSubmit,
    submit,
  }
}
