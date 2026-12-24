import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetProfileData, mockEditNameForm } = vi.hoisted(() => ({
  mockGetProfileData: vi.fn(),
  mockEditNameForm: vi.fn(),
}))

vi.mock('@/lib/queries/profile', () => ({ getProfileData: mockGetProfileData }))
vi.mock('./change-password-form', () => ({ ChangePasswordForm: () => <p>password form</p> }))
vi.mock('./edit-name-form', () => ({
  EditNameForm: (props: unknown) => {
    mockEditNameForm(props)
    return <p>name form</p>
  },
}))
vi.mock('../gdpr-actions', () => ({ exportMyData: vi.fn() }))

import { SettingsContent } from './settings-content'

const PROFILE = {
  fullName: 'Alice Pilot',
  email: 'alice@example.com',
  organizationName: 'Sky Academy',
  memberSince: '2026-01-01T00:00:00Z',
  role: 'student',
  dateOfBirth: '1990-05-04',
}

beforeEach(() => {
  vi.resetAllMocks()
  mockGetProfileData.mockResolvedValue(PROFILE)
})

describe('SettingsContent', () => {
  it('puts Profile and Your Data in one two-column band', async () => {
    render(await SettingsContent())
    const band = screen.getByText('Profile').closest('[data-slot="card"]') as HTMLElement
    expect(band).toContainElement(screen.getByText('Your Data'))
    expect(band.className).toContain('lg:grid-cols-2')
  })

  it('places Display Name and Change Password side by side below the band', async () => {
    render(await SettingsContent())
    const row = screen.getByText('name form').parentElement as HTMLElement
    expect(row).toContainElement(screen.getByText('password form'))
    expect(row.className).toContain('lg:grid-cols-2')
  })

  it('renders no Quiz Statistics section', async () => {
    render(await SettingsContent())
    expect(screen.queryByText('Quiz Statistics')).not.toBeInTheDocument()
  })

  it.each([
    ['a student with a confirmed date', 'student', '1990-05-04', { current: '1990-05-04' }],
    ['a student without a confirmed date', 'student', null, { current: null }],
    ['an instructor', 'instructor', null, undefined],
    ['an admin', 'admin', null, undefined],
  ])('gives %s the right date of birth field', async (_who, role, dateOfBirth, field) => {
    mockGetProfileData.mockResolvedValue({ ...PROFILE, role, dateOfBirth })

    render(await SettingsContent())

    expect(mockEditNameForm).toHaveBeenCalledWith({
      currentName: 'Alice Pilot',
      dateOfBirth: field,
    })
  })
})
