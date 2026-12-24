import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Mock Base UI Select to avoid portal complexity in jsdom.
vi.mock('@/components/ui/select', () => ({
  Select: ({
    value,
    disabled,
    children,
  }: {
    value: string
    disabled?: boolean
    onValueChange: (v: string) => void
    children: React.ReactNode
    items?: { value: string; label: string }[]
  }) => (
    <div data-testid="select" data-value={value} data-disabled={disabled ? 'true' : undefined}>
      {children}
    </div>
  ),
  SelectTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => (
    <div data-value={value}>{children}</div>
  ),
}))

import { StudentFormFields } from './student-form-fields'

const BASE_PROPS = {
  isEdit: false,
  isPending: false,
  email: 'alice@example.com',
  fullName: 'Alice',
  role: 'student',
  dateOfBirth: null as string | null,
  dateOfBirthRequired: true,
  courses: [],
  courseIds: [] as string[],
  onCourseIdsChange: vi.fn(),
  onEmailChange: vi.fn(),
  onFullNameChange: vi.fn(),
  onRoleChange: vi.fn(),
  onDateOfBirthChange: vi.fn(),
}

describe('StudentFormFields', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('renders the email, full name, and role fields', () => {
    render(<StudentFormFields {...BASE_PROPS} />)
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
    expect(screen.getByLabelText('Full name')).toBeInTheDocument()
    expect(screen.getByText('Role')).toBeInTheDocument()
  })

  it('never renders a password field', () => {
    render(<StudentFormFields {...BASE_PROPS} />)
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument()
  })

  it('disables the email field in edit mode', () => {
    render(<StudentFormFields {...BASE_PROPS} isEdit={true} />)
    expect(screen.getByLabelText('Email')).toBeDisabled()
  })

  it('enables the email field in create mode', () => {
    render(<StudentFormFields {...BASE_PROPS} isEdit={false} />)
    expect(screen.getByLabelText('Email')).not.toBeDisabled()
  })

  it('shows the Admin role option only in edit mode', () => {
    render(<StudentFormFields {...BASE_PROPS} isEdit={true} />)
    expect(screen.getByText('Admin')).toBeInTheDocument()
  })

  it('does not show the Admin role option in create mode', () => {
    render(<StudentFormFields {...BASE_PROPS} isEdit={false} />)
    expect(screen.queryByText('Admin')).not.toBeInTheDocument()
  })

  it('always shows the Instructor and Student role options in both modes', () => {
    const { unmount } = render(<StudentFormFields {...BASE_PROPS} isEdit={false} />)
    expect(screen.getByText('Instructor')).toBeInTheDocument()
    expect(screen.getByText('Student')).toBeInTheDocument()
    unmount()

    render(<StudentFormFields {...BASE_PROPS} isEdit={true} />)
    expect(screen.getByText('Instructor')).toBeInTheDocument()
    expect(screen.getByText('Student')).toBeInTheDocument()
  })

  it('disables the role select when isPending is true', () => {
    render(<StudentFormFields {...BASE_PROPS} isPending={true} />)
    const roleSelect = screen.getByTestId('select')
    expect(roleSelect).toHaveAttribute('data-disabled', 'true')
  })

  it('disables all inputs when isPending is true', () => {
    render(<StudentFormFields {...BASE_PROPS} isPending={true} />)
    expect(screen.getByLabelText('Email')).toBeDisabled()
    expect(screen.getByLabelText('Full name')).toBeDisabled()
  })

  it.each(['student', 'instructor', 'admin'])(
    'renders the course checkboxes for role %s',
    (role) => {
      render(
        <StudentFormFields
          {...BASE_PROPS}
          role={role}
          courses={[{ id: 'c1', short: 'PPL', name: 'PPL(A)' }]}
        />,
      )
      expect(screen.getByRole('checkbox', { name: 'PPL(A)' })).toBeInTheDocument()
    },
  )

  it('shows no date field when there is no date to give', () => {
    render(<StudentFormFields {...BASE_PROPS} />)
    expect(screen.queryByLabelText('Date of birth')).not.toBeInTheDocument()
  })

  it.each([true, false])('marks the date of birth as required: %s', (required) => {
    render(
      <StudentFormFields {...BASE_PROPS} dateOfBirth="1990-05-04" dateOfBirthRequired={required} />,
    )
    const field = screen.getByLabelText('Date of birth')
    expect(field).toHaveValue('1990-05-04')
    expect((field as HTMLInputElement).required).toBe(required)
  })
})
