'use client'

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

export function StudentFormFields({
  isEdit,
  isPending,
  email,
  fullName,
  role,
  dateOfBirth,
  dateOfBirthRequired,
  courses,
  courseIds,
  onCourseIdsChange,
  onEmailChange,
  onFullNameChange,
  onRoleChange,
  onDateOfBirthChange,
}: Readonly<Props>) {
  const roleItems = isEdit ? [roleItem('admin'), ...BASE_ROLE_ITEMS] : BASE_ROLE_ITEMS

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
        />
      )}

      <div className="grid gap-2">
        <Label htmlFor="role">Role</Label>
        <Select
          value={role}
          onValueChange={(v) => {
            if (v) onRoleChange(v)
          }}
          disabled={isPending}
          items={roleItems}
        >
          <SelectTrigger id="role">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {roleItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <StudentCourseFields
        courses={courses}
        value={courseIds}
        disabled={isPending}
        onChange={onCourseIdsChange}
      />
    </div>
  )
}
