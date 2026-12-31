import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// #2319: name and date of birth in the settings. Only the Supabase client is a fake.

const { db } = vi.hoisted(() => ({
  db: {
    role: 'student',
    userId: 'u1',
    dateOfBirth: '1990-05-04',
    confirmedAt: '2026-01-02T00:00:00Z' as string | null,
    updateError: null as { message: string; code?: string } | null,
    updates: [] as Record<string, unknown>[],
  },
}))

// The connection probe asks the auth server; it is outside the system under test.
vi.mock('@/app/app/quiz/session/_utils/classify-failure', () => ({
  classifyFailure: async (thrown?: unknown) => (thrown instanceof TypeError ? 'offline' : 'server'),
  linkIsDown: async () => false,
}))
// The real action, wrapped so that a test can lose its response on the way back.
vi.mock('../actions', async () => {
  const real = await vi.importActual<typeof import('../actions')>('../actions')
  return { ...real, updateOwnIdentity: vi.fn(real.updateOwnIdentity) }
})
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
            date_of_birth: db.role === 'student' ? db.dateOfBirth : null,
            date_of_birth_confirmed_at: db.role === 'student' ? db.confirmedAt : null,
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
          data: {
            claims: { sub: db.userId, role: 'authenticated', amr: [{ method: 'password' }] },
          },
          error: null,
        }),
        getUser: async () => ({ data: { user: { id: db.userId } }, error: null }),
      },
      from,
      rpc: async () => ({ data: null, error: null }),
    }),
  }
})

import { updateOwnIdentity } from '../actions'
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
  db.dateOfBirth = '1990-05-04'
  db.confirmedAt = '2026-01-02T00:00:00Z'
  vi.mocked(updateOwnIdentity).mockClear()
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

  it('saves a new name of a confirmed student without sending the date', async () => {
    await renderSettings('student')

    await changeName('Ada King')
    await save()
    expect(await screen.findByText(/^Saved \d{2}:\d{2} UTC$/)).toBeInTheDocument()
    expect(db.updates).toEqual([{ full_name: 'Ada King' }])

    await changeName('Ada Byron')
    await save()
    await waitFor(() =>
      expect(db.updates).toEqual([{ full_name: 'Ada King' }, { full_name: 'Ada Byron' }]),
    )
  })

  it('does not show a date that the student has not confirmed and asks for it', async () => {
    db.dateOfBirth = '1987-03-14'
    db.confirmedAt = null
    await renderSettings('student')

    expect(dateField()).toHaveValue('')
    expect(document.body.innerHTML).not.toContain('1987-03-14')

    await changeName('Ada King')
    await save()
    expect(await screen.findByText('Enter your date of birth.')).toBeInTheDocument()
    expect(updateOwnIdentity).not.toHaveBeenCalled()
  })

  it('saves the date typed back to the first value after the answer to a new date was lost', async () => {
    const real = (await vi.importActual<typeof import('../actions')>('../actions'))
      .updateOwnIdentity
    vi.mocked(updateOwnIdentity).mockImplementationOnce(async (input) => {
      await real(input)
      throw new TypeError('Failed to fetch')
    })
    await renderSettings('student')

    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })
    await save()
    await waitFor(() => expect(db.updates).toEqual([{ date_of_birth: '1991-06-07' }]))

    fireEvent.change(dateField(), { target: { value: '1990-05-04' } })
    expect(screen.getByRole('button', { name: /save/i })).toBeEnabled()
    await save()

    await waitFor(() => expect(db.updates.at(-1)).toEqual({ date_of_birth: '1990-05-04' }))
    expect(db.updates).toHaveLength(2)
  })

  it('sends only the new name after a new date was saved', async () => {
    await renderSettings('student')
    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })
    await save()
    expect(await screen.findByText(/^Saved \d{2}:\d{2} UTC$/)).toBeInTheDocument()

    await changeName('Ada King')
    await save()

    await waitFor(() => expect(db.updates).toHaveLength(2))
    expect(db.updates[1]).toEqual({ full_name: 'Ada King' })
  })

  it('sends only the date when only the date was changed', async () => {
    await renderSettings('student')

    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })
    await save()

    await waitFor(() => expect(db.updates).toEqual([{ date_of_birth: '1991-06-07' }]))
  })

  it('sends the date again with a new name when the answer to the date was lost', async () => {
    const real = (await vi.importActual<typeof import('../actions')>('../actions'))
      .updateOwnIdentity
    vi.mocked(updateOwnIdentity).mockImplementationOnce(async (input) => {
      await real(input)
      throw new TypeError('Failed to fetch')
    })
    await renderSettings('student')
    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })
    await save()
    await waitFor(() => expect(db.updates).toHaveLength(1))

    await changeName('Ada King')
    await save()

    await waitFor(() =>
      expect(db.updates).toEqual([
        { date_of_birth: '1991-06-07' },
        { full_name: 'Ada King', date_of_birth: '1991-06-07' },
      ]),
    )
  })

  it('says that a save is slow and still takes a newer name, which it saves once', async () => {
    const real = (await vi.importActual<typeof import('../actions')>('../actions'))
      .updateOwnIdentity
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    vi.mocked(updateOwnIdentity).mockImplementationOnce(async (input) => {
      await held
      return real(input)
    })
    await renderSettings('student')
    vi.useFakeTimers()
    try {
      const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
      const button = () => screen.getByRole('button', { name: /^sav/i })
      const typeName = (value: string) => fireEvent.change(nameField(), { target: { value } })
      typeName('Ada King')
      fireEvent.click(button())

      await pass(15_000)

      expect(screen.getByRole('status')).toHaveTextContent(
        'Not saved yet. This takes longer than usual. Check your connection.',
      )
      expect(button()).toBeEnabled()

      typeName('Ada Byron')
      fireEvent.click(button())
      release()
      await pass(0)
      await pass(60_000)

      expect(db.updates).toEqual([{ full_name: 'Ada King' }, { full_name: 'Ada Byron' }])
      expect(screen.getByRole('status')).toHaveTextContent(/^Saved \d{2}:\d{2} UTC$/)
    } finally {
      vi.useRealTimers()
    }
  })
})
