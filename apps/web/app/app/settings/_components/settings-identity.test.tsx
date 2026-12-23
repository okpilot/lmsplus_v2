import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// #2319: name and date of birth in the settings. Only the Supabase client is a fake.

const { db } = vi.hoisted(() => ({
  db: {
    role: 'student',
    userId: 'u1',
    updateError: null as { message: string; code?: string } | null,
    updates: [] as Record<string, unknown>[],
  },
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../gdpr-actions', () => ({ exportMyData: vi.fn() }))
vi.mock('../password-actions', () => ({ changePassword: vi.fn() }))

vi.mock('@repo/db/server', () => {
  function from(table: string) {
    let isUpdate = false
    const row = () =>
      table === 'organizations'
        ? { name: 'Test School' }
        : {
            id: db.userId,
            full_name: 'Ada Lovelace',
            email: 'ada@example.com',
            role: db.role,
            organization_id: 'o1',
            created_at: '2026-01-01T00:00:00Z',
            date_of_birth: db.role === 'student' ? '1990-05-04' : null,
            date_of_birth_confirmed_at: db.role === 'student' ? '2026-01-02T00:00:00Z' : null,
          }
    const result = (single: boolean) => {
      if (isUpdate) {
        return { data: db.updateError ? null : [{ id: db.userId }], error: db.updateError }
      }
      return { data: single ? row() : [row()], error: null }
    }
    const builder: Record<string, unknown> = {
      update: (values: Record<string, unknown>) => {
        isUpdate = true
        db.updates.push(values)
        return builder
      },
      single: async () => result(true),
      maybeSingle: async () => result(true),
      // biome-ignore lint/suspicious/noThenProperty: a Supabase query is awaitable
      then: (resolve: (v: unknown) => unknown) => resolve(result(false)),
    }
    for (const method of ['select', 'eq', 'is', 'returns']) builder[method] = () => builder
    return builder
  }
  return {
    createServerSupabaseClient: async () => ({
      auth: {
        getClaims: async () => ({
          data: { claims: { sub: db.userId, role: 'authenticated' } },
          error: null,
        }),
        getUser: async () => ({ data: { user: { id: db.userId } }, error: null }),
      },
      from,
      rpc: async () => ({ data: null, error: null }),
    }),
  }
})

import { SettingsContent } from './settings-content'

async function renderSettings(role: string) {
  db.role = role
  db.userId = `user-${role}`
  render(await SettingsContent())
}

const nameField = () => screen.getByLabelText('Full name')
const dateField = () => screen.getByLabelText(/^date of birth/i)

async function changeName(name: string) {
  const user = userEvent.setup()
  await user.clear(nameField())
  await user.type(nameField(), name)
}

async function save() {
  const form = nameField().closest('form') as HTMLFormElement
  await userEvent.click(within(form).getByRole('button', { name: /save/i }))
}

beforeEach(() => {
  db.updates = []
  db.updateError = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('name and date of birth in the settings', () => {
  it('requires the date from a student and saves a name without one for staff', async () => {
    await renderSettings('student')
    expect(dateField()).toBeRequired()
    await changeName('Ada King')
    fireEvent.change(dateField(), { target: { value: '1990-05-05' } })
    fireEvent.change(dateField(), { target: { value: '' } })
    await save()
    expect(db.updates).toEqual([])
    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })
    await save()
    await waitFor(() =>
      expect(db.updates).toEqual([{ full_name: 'Ada King', date_of_birth: '1991-06-07' }]),
    )

    cleanup()
    db.updates = []
    await renderSettings('admin')
    expect(screen.queryByLabelText(/date of birth/i)).not.toBeInTheDocument()
    await changeName('Grace Hopper')
    await save()
    await waitFor(() => expect(db.updates).toEqual([{ full_name: 'Grace Hopper' }]))
  })

  it('tells a student in an exam to change it after the exam', async () => {
    db.updateError = { message: 'live_exam_in_progress', code: 'P0001' }
    await renderSettings('student')

    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })
    await save()

    expect(await screen.findByText(/You can change this after your exam\./)).toBeInTheDocument()
  })
})
