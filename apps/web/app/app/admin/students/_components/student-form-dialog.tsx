'use client'

import type { ReactElement } from 'react'
import { useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { LoadingButton } from '@/components/ui/loading-button'
import { useStudentForm } from '../_hooks/use-student-form'
import type { CourseOption, StudentRow } from '../types'
import { CreatedStudentPanel } from './created-student-panel'
import { StudentFormFields } from './student-form-fields'
import { hasDateOfBirthField, submitHint } from './student-form-payload'

type Props = {
  student?: StudentRow
  courses?: CourseOption[]
  trigger?: ReactElement
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

type FormState = ReturnType<typeof useStudentForm>

type BodyProps = { form: FormState; student: StudentRow | undefined; courses: CourseOption[] }

function SubmitHint({ text }: Readonly<{ text: string }>) {
  return (
    <p id="student-submit-hint" className="text-caption text-muted-foreground">
      {text}
    </p>
  )
}

function FormBody({ form, student, courses }: Readonly<BodyProps>) {
  const isEdit = !!student
  const { values, change, isPending, canSubmit } = form
  const hasDate = hasDateOfBirthField(student, values.role)
  return (
    <>
      <StudentFormFields
        isEdit={isEdit}
        isPending={isPending}
        email={values.email}
        fullName={values.fullName}
        role={values.role}
        dateOfBirth={hasDate ? values.dateOfBirth : null}
        dateOfBirthRequired={!isEdit || !!student.date_of_birth}
        dateOfBirthInput={form.dateOfBirthInput}
        courses={courses}
        courseIds={values.courseIds}
        onCourseIdsChange={(courseIds) => change({ courseIds })}
        onEmailChange={(email) => change({ email })}
        onFullNameChange={(fullName) => change({ fullName })}
        onRoleChange={(role) => change({ role })}
        onDateOfBirthChange={(dateOfBirth) => change({ dateOfBirth, dateOfBirthEdited: true })}
      />
      {canSubmit ? null : <SubmitHint text={submitHint(isEdit, hasDate)} />}
      <DialogFooter showCloseButton>
        <LoadingButton
          onClick={form.submit}
          loading={isPending}
          disabled={!canSubmit}
          loadingText="Saving…"
          aria-describedby={canSubmit ? undefined : 'student-submit-hint'}
        >
          {isEdit ? 'Save Changes' : 'Create Student'}
        </LoadingButton>
      </DialogFooter>
    </>
  )
}

function FormHeader({ isEdit }: Readonly<{ isEdit: boolean }>) {
  return (
    <DialogHeader>
      <DialogTitle>{isEdit ? 'Edit Student' : 'New Student'}</DialogTitle>
      <DialogDescription>
        {isEdit
          ? 'Update the student details below.'
          : 'Fill in the details to create a new student account.'}
      </DialogDescription>
    </DialogHeader>
  )
}

export function StudentFormDialog({
  student,
  courses = [],
  trigger,
  open: controlledOpen,
  onOpenChange,
}: Readonly<Props>) {
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen ?? internalOpen
  const setOpen = onOpenChange ?? setInternalOpen
  const form = useStudentForm({ student, open, onClose: () => setOpen(false) })
  const { createdStudent } = form

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        // Block only closing: the post-create panel closes through its own Close, disabled mid-send.
        if (!v && (form.isPending || createdStudent)) return
        setOpen(v)
      }}
    >
      {controlledOpen === undefined && <DialogTrigger render={trigger} />}
      <DialogContent className="sm:max-w-dialog-md" showCloseButton={!createdStudent}>
        <FormHeader isEdit={!!student} />
        {createdStudent ? (
          <CreatedStudentPanel
            studentId={createdStudent.id}
            email={createdStudent.email}
            fullName={createdStudent.fullName}
            onClose={() => setOpen(false)}
          />
        ) : (
          <FormBody form={form} student={student} courses={courses} />
        )}
      </DialogContent>
    </Dialog>
  )
}
