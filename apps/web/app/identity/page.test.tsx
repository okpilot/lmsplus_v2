import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Children, cloneElement, isValidElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// #2319: the identity step at /identity. Only the Supabase client and Next navigation are fakes.

const { db, net, mockNavigate } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  // The way from the browser to the server: it can be down, or hold a request back.
  net: {
    down: false,
    held: null as Promise<void> | null,
    loseAnswer: false,
    cutAfterStore: false,
  },
  db: {
    signedIn: true,
    consent: true,
    step: 'step' as string | null,
    stepError: null as { message: string } | null,
    name: 'Ada Lovelace' as string | null,
    updateError: null as { message: string; code?: string } | null,
    updatedRows: 1,
    updates: [] as Record<string, unknown>[],
    profileError: null as { message: string } | null,
  },
}))

vi.mock('next/navigation', async () => ({
  ...(await vi.importActual<typeof import('next/navigation')>('next/navigation')),
  redirect: (url: string) => {
    mockNavigate(url)
    throw Object.assign(new Error(`NEXT_REDIRECT:${url}`), {
      digest: `NEXT_REDIRECT;replace;${url};307;`,
    })
  },
  useRouter: () => ({ push: mockNavigate, replace: mockNavigate, refresh: vi.fn() }),
}))
// The connection probe asks the auth server; it is outside the system under test.
vi.mock('@/app/app/quiz/session/_utils/classify-failure', () => ({
  classifyFailure: async (thrown?: unknown) => (thrown instanceof TypeError ? 'offline' : 'server'),
  linkIsDown: async () => false,
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
// The real action runs; only the network in front of it is faked.
vi.mock('./actions/confirm-identity', async (importOriginal) => {
  const real = await importOriginal<typeof import('./actions/confirm-identity')>()
  return {
    ...real,
    confirmIdentity: async (...args: Parameters<typeof real.confirmIdentity>) => {
      if (net.down) throw new TypeError('Failed to fetch')
      await net.held
      const answer = await real.confirmIdentity(...args)
      if (net.loseAnswer) throw new Error('answer lost')
      if (net.cutAfterStore) throw new TypeError('Failed to fetch')
      return answer
    },
  }
})

vi.mock('@repo/db/server', () => {
  const STORED_DATE = '1987-03-14'
  function from() {
    let isUpdate = false
    const row = () => ({
      id: 'u1',
      full_name: db.name,
      email: 'ada@example.com',
      role: 'student',
      organization_id: 'o1',
      created_at: '2026-01-01T00:00:00Z',
      date_of_birth: STORED_DATE,
      date_of_birth_confirmed_at: null,
    })
    const result = (single: boolean) => {
      if (isUpdate) {
        const rows = Array.from({ length: db.updatedRows }, () => ({ id: 'u1' }))
        return { data: db.updateError ? null : rows, error: db.updateError }
      }
      if (db.profileError) return { data: null, error: db.profileError }
      return { data: single ? row() : [row()], error: null }
    }
    const builder: Record<string, unknown> = {
      update: (values: Record<string, unknown>) => {
        isUpdate = true
        db.updates.push(values)
        if (!db.updateError && typeof values.full_name === 'string') db.name = values.full_name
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
  const claims = () => ({
    sub: 'u1',
    email: 'ada@example.com',
    role: 'authenticated',
    amr: [{ method: 'password' }],
  })
  return {
    createServerSupabaseClient: async () => ({
      auth: {
        getClaims: async () => ({
          data: db.signedIn ? { claims: claims() } : null,
          error: null,
        }),
        getUser: async () => ({
          data: { user: db.signedIn ? { id: 'u1', email: 'ada@example.com' } : null },
          error: null,
        }),
      },
      from,
      rpc: async (name: string) => {
        if (name === 'check_consent_status') {
          return { data: [{ has_tos: db.consent, has_privacy: db.consent }], error: null }
        }
        if (name === 'get_identity_step') {
          return { data: db.stepError ? null : db.step, error: db.stepError }
        }
        return { data: null, error: { message: `unexpected rpc ${name}` } }
      },
    }),
  }
})

import IdentityPage from './page'

type Component = (props: unknown) => Promise<ReactNode>

/** jsdom cannot render async Server Components, so resolve them first. */
async function resolveServer(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolveServer))
  if (!isValidElement<{ children?: ReactNode }>(node)) return node
  if (typeof node.type === 'function' && node.type.constructor.name === 'AsyncFunction') {
    return resolveServer(await (node.type as unknown as Component)(node.props))
  }
  if (node.props.children === undefined) return node
  const children = await Promise.all(Children.toArray(node.props.children).map(resolveServer))
  return cloneElement(node, undefined, ...children)
}

type Search = Record<string, string | string[]>

async function renderPage(search: Search = {}) {
  const Page = IdentityPage as unknown as Component
  const tree = await resolveServer(await Page({ searchParams: Promise.resolve(search) }))
  return render(tree as React.ReactElement)
}

const dateField = () => screen.getByLabelText(/^date of birth/i)
const submit = () => userEvent.click(screen.getByRole('button', { name: 'Continue' }))

beforeEach(() => {
  mockNavigate.mockClear()
  Object.assign(net, { down: false, held: null, loseAnswer: false, cutAfterStore: false })
  Object.assign(db, {
    signedIn: true,
    consent: true,
    step: 'step',
    stepError: null,
    name: 'Ada Lovelace',
    updateError: null,
    updatedRows: 1,
    updates: [],
    profileError: null,
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('identity step page', () => {
  it('shows the name and asks for the date without the stored date', async () => {
    const { container } = await renderPage()

    expect(screen.getByText(/Ada Lovelace/)).toBeInTheDocument()
    expect(screen.getByText(/Type your date of birth to confirm who you are\./)).toBeInTheDocument()
    expect(dateField()).toHaveValue('')
    expect(container.innerHTML).not.toContain('1987-03-14')
  })

  it.each(['', '   ', null])('requires a name when the stored name is %j', async (name) => {
    db.name = name

    await renderPage()

    expect(screen.getByRole('textbox', { name: /name/i })).toBeRequired()
  })

  it('saves a date that differs from the stored one and opens the dashboard', async () => {
    await renderPage()

    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })
    await submit()

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/app/dashboard'))
    expect(db.updates).toEqual([expect.objectContaining({ date_of_birth: '1991-06-07' })])
  })

  it('accepts no second send while the dashboard opens', async () => {
    await renderPage()

    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })
    await submit()

    const button = await screen.findByRole('button', { name: /Opening the app/ })
    expect(button).toBeDisabled()
  })

  it('asks for the date and saves nothing while it is empty', async () => {
    await renderPage()

    await submit()

    expect(await screen.findByRole('alert')).toHaveTextContent('Enter your date of birth.')
    expect(db.updates).toEqual([])
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('saves the typed name with the date when no name is stored', async () => {
    db.name = null
    await renderPage()
    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })

    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Name is required')
    expect(db.updates).toEqual([])

    await userEvent.type(screen.getByRole('textbox', { name: /name/i }), '  Grace Hopper ')
    await submit()

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/app/dashboard'))
    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(db.updates).toEqual([{ full_name: 'Grace Hopper', date_of_birth: '1991-06-07' }])
  })

  it('asks for a missing name in the form before it sends anything', async () => {
    db.name = null
    await renderPage()
    // A request would now be answered with the expired sign-in.
    db.signedIn = false
    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })

    await submit()

    expect(await screen.findByRole('alert')).toHaveTextContent('Name is required')
  })

  it('tells a student in an exam to do this after the exam', async () => {
    db.updateError = { message: 'live_exam_in_progress', code: 'P0001' }
    await renderPage()

    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })
    await submit()

    expect(await screen.findByText(/You can do this after your exam\./)).toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('stays on the step when no row was saved', async () => {
    db.updatedRows = 0
    await renderPage()

    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })
    await submit()

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it.each([
    ['a visitor to the sign-in page', { signedIn: false }, '/'],
    ['a user without consent to the consent page', { consent: false }, '/consent'],
    ['a confirmed user to the dashboard', { step: 'done' }, '/app/dashboard'],
    ['a user in an exam to the dashboard', { step: 'exam' }, '/app/dashboard'],
    ['a user without a profile to the dashboard', { step: null }, '/app/dashboard'],
  ])('sends %s', async (_label, state, address) => {
    Object.assign(db, state)

    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT')
    expect(mockNavigate).toHaveBeenCalledWith(address)
  })

  it('shows no form and does not redirect when the profile cannot be read', async () => {
    db.profileError = { message: 'profile boom' }

    await expect(renderPage()).rejects.toThrow('profile boom')

    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('shows no form and does not redirect when the step cannot be read', async () => {
    db.stepError = { message: 'boom' }

    await renderPage().catch(() => undefined)

    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
  })
})

describe('a correction that is typed while the app saves', () => {
  const nameField = () => screen.queryByRole('textbox', { name: /name/i })
  const line = () => screen.getByRole('status')
  const typeDate = (value: string) => fireEvent.change(dateField(), { target: { value } })
  /** Lets the pending answers and the given time pass on the fake clock. */
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
  const pressContinue = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await pass(0)
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps a date changed while the app tries again, and saves it on Continue', async () => {
    await renderPage()
    vi.useFakeTimers()
    net.down = true
    typeDate('1991-06-07')
    await pressContinue()
    expect(line()).toHaveTextContent('The app tries again on its own.')

    typeDate('1992-07-08')
    net.down = false
    await pass(10_000)

    expect(db.updates).toEqual([expect.objectContaining({ date_of_birth: '1991-06-07' })])
    expect(line()).toHaveTextContent('Not saved yet')
    expect(line()).not.toHaveTextContent('tries again')
    expect(dateField()).toHaveValue('1992-07-08')
    expect(mockNavigate).not.toHaveBeenCalled()

    await pressContinue()

    expect(db.updates.at(-1)).toEqual(expect.objectContaining({ date_of_birth: '1992-07-08' }))
    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith('/app/dashboard')
  })

  it('does not call an earlier saved date saved after a later save failed', async () => {
    await renderPage()
    vi.useFakeTimers()
    let release = () => {}
    net.held = new Promise<void>((resolve) => (release = resolve))
    typeDate('1991-06-07')
    await pressContinue()
    typeDate('1992-07-08')
    release()
    await pass(0)

    // The second date is stored, but its answer does not arrive.
    net.loseAnswer = true
    await pressContinue()
    expect(screen.getByRole('alert')).toHaveTextContent('Your changes were not saved.')
    expect(db.updates.at(-1)).toEqual(expect.objectContaining({ date_of_birth: '1992-07-08' }))
    typeDate('1991-06-07')

    expect(line()).toHaveTextContent('Not saved yet')
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('keeps the field for a name changed during the save, and saves it on Continue', async () => {
    db.name = null
    await renderPage()
    vi.useFakeTimers()
    let release = () => {}
    net.held = new Promise<void>((resolve) => (release = resolve))
    typeDate('1991-06-07')
    fireEvent.change(screen.getByRole('textbox', { name: /name/i }), {
      target: { value: 'Grace Hopper' },
    })
    await pressContinue()

    fireEvent.change(screen.getByRole('textbox', { name: /name/i }), {
      target: { value: 'Grace Brewster Hopper' },
    })
    release()
    await pass(0)
    expect(db.updates).toEqual([{ full_name: 'Grace Hopper', date_of_birth: '1991-06-07' }])

    expect(screen.queryAllByRole('textbox', { name: /name/i })).toHaveLength(1)
    expect(nameField()).toHaveValue('Grace Brewster Hopper')
    expect(screen.queryByText(/correct it in Settings/)).not.toBeInTheDocument()
    expect(line()).toHaveTextContent('Not saved yet')
    expect(mockNavigate).not.toHaveBeenCalled()

    await pressContinue()

    expect(db.updates.at(-1)).toEqual({
      full_name: 'Grace Brewster Hopper',
      date_of_birth: '1991-06-07',
    })
    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith('/app/dashboard')
  })

  it('saves a name corrected while the app tries again, after a save whose answer was lost', async () => {
    db.name = null
    await renderPage()
    vi.useFakeTimers()
    net.cutAfterStore = true
    typeDate('1991-06-07')
    fireEvent.change(screen.getByRole('textbox', { name: /name/i }), {
      target: { value: 'Grace Hopper' },
    })
    await pressContinue()
    expect(db.updates).toEqual([{ full_name: 'Grace Hopper', date_of_birth: '1991-06-07' }])
    expect(line()).toHaveTextContent('The app tries again on its own.')

    fireEvent.change(screen.getByRole('textbox', { name: /name/i }), {
      target: { value: 'Grace Brewster Hopper' },
    })
    net.cutAfterStore = false
    await pass(10_000)
    expect(mockNavigate).not.toHaveBeenCalled()
    await pressContinue()

    expect(db.updates.at(-1)).toEqual({
      full_name: 'Grace Brewster Hopper',
      date_of_birth: '1991-06-07',
    })
    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith('/app/dashboard')
  })

  it('says after 15 seconds that the save is slow, and takes a newer date', async () => {
    await renderPage()
    vi.useFakeTimers()
    let release = () => {}
    net.held = new Promise<void>((resolve) => (release = resolve))
    typeDate('1991-06-07')
    await pressContinue()

    await pass(15_000)

    expect(line()).toHaveTextContent(
      'Not saved yet. This takes longer than usual. Check your connection.',
    )
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()

    typeDate('1992-07-08')
    await pressContinue()
    release()
    await pass(0)
    await pass(0)

    expect(db.updates.map((update) => update.date_of_birth)).toEqual(['1991-06-07', '1992-07-08'])
    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith('/app/dashboard')
  })
})

describe('leaving the identity step', () => {
  it('offers a sign out, also while a save runs', async () => {
    await renderPage()
    const signOut = screen.queryByRole('button', { name: 'Sign out' })
    expect(signOut).toBeInTheDocument()
    let release = () => {}
    net.held = new Promise<void>((resolve) => (release = resolve))

    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })
    await submit()

    // The save is still on its way.
    expect(db.updates).toEqual([])
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(signOut).toBeEnabled()

    release()
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/app/dashboard'))
  })
})

describe('the page that the student asked for', () => {
  const asked = { next: '/app/internal-exam' }

  async function saveFrom(search: Search) {
    const view = await renderPage(search)
    fireEvent.change(dateField(), { target: { value: '1991-06-07' } })
    await submit()
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled())
    return view
  }

  it('opens after the save', async () => {
    await saveFrom(asked)

    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith('/app/internal-exam')
  })

  it.each([
    ['an address of another site', 'https://evil.example/app/internal-exam'],
    ['a path outside the app', '/auth/reset-password'],
    ['a list of two values', ['/app/internal-exam', '/app/settings']],
  ])('gives way to the dashboard for %s', async (_label, next) => {
    await saveFrom({ next })

    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith('/app/dashboard')
  })

  it('opens at once when the step is not open', async () => {
    db.step = 'done'

    await expect(renderPage(asked)).rejects.toThrow('NEXT_REDIRECT')

    expect(mockNavigate).toHaveBeenCalledWith('/app/internal-exam')
  })

  it('is kept on the way to the consent page', async () => {
    db.consent = false

    await expect(renderPage(asked)).rejects.toThrow('NEXT_REDIRECT')

    expect(mockNavigate).toHaveBeenCalledWith('/consent?next=%2Fapp%2Finternal-exam')
  })
})
