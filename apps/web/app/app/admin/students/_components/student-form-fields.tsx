'use client'

import type { Ref } from 'react'
import { DateOfBirthField } from '@/components/date-of-birth-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { roleLabel } from '@/lib/constants/roles'
import type { CourseOption } from '../types'
import { StudentCourseFields } from './student-course-fields'

type Props = {
  isEdit: boolean
  isPending: boolean
  email: string
  fullName: string
  role: string
  /** null hides the field. */
  dateOfBirth: string | null
  dateOfBirthRequired: boolean
  dateOfBirthInput?: { ref: Ref<HTMLInputElement>; error: string | null }
  courses: CourseOption[]
  courseIds: string[]
  onCourseIdsChange: (value: string[]) => void
  onEmailChange: (value: string) => void
  onFullNameChange: (value: string) => void
  onRoleChange: (value: string) => void
  onDateOfBirthChange: (value: string) => void
}

const roleItem = (value: string) => ({ value, label: roleLabel(value) })

const BASE_ROLE_ITEMS = [roleItem('instructor'), roleItem('student')]

type RoleFieldProps = {
  isEdit: boolean
  value: string
  onChange: (value: string) => void
  disabled: boolean
}

function RoleField({ isEdit, value, onChange, disabled }: Readonly<RoleFieldProps>) {
  const items = isEdit ? [roleItem('admin'), ...BASE_ROLE_ITEMS] : BASE_ROLE_ITEMS
  return (
    <div className="grid gap-2">
      <Label htmlFor="role">Role</Label>
      <Select
        value={value}
        onValueChange={(v) => {
          if (v) onChange(v)
        }}
        disabled={disabled}
        items={items}
      >
        <SelectTrigger id="role">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function StudentFormFields({
  isEdit,
  isPending,
  email,
  fullName,
  role,
  dateOfBirth,
  dateOfBirthRequired,
  dateOfBirthInput,
  courses,
  courseIds,
  onCourseIdsChange,
  onEmailChange,
  onFullNameChange,
  onRoleChange,
  onDateOfBirthChange,
}: Readonly<Props>) {
  return (
    <div className="grid gap-4 py-2">
      <div className="grid gap-2">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          type="email"
          value={email}
          onChange={(e) => onEmailChange(e.target.value)}
          disabled={isEdit || isPending}
          required
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="fullName">Full name</Label>
        <Input
          id="fullName"
          value={fullName}
          onChange={(e) => onFullNameChange(e.target.value)}
          disabled={isPending}
          required
        />
      </div>

      {dateOfBirth === null ? null : (
        <DateOfBirthField
          value={dateOfBirth}
          onChange={onDateOfBirthChange}
          disabled={isPending}
          required={dateOfBirthRequired}
          {...dateOfBirthInput}
        />
      )}

      <RoleField isEdit={isEdit} value={role} onChange={onRoleChange} disabled={isPending} />

      <StudentCourseFields
        courses={courses}
        value={courseIds}
        disabled={isPending}
        onChange={onCourseIdsChange}
      />
    </div>
  )
}
