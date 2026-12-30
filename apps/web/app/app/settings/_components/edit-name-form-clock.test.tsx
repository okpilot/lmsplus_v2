import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { updateOwnIdentity } = vi.hoisted(() => ({ updateOwnIdentity: vi.fn() }))
vi.mock('../actions', () => ({ updateOwnIdentity }))

const SERVER_TODAY = '2026-10-01'
const SERVER_TOMORROW = '2026-10-02'
const RULE = 'Enter a date from 1 January 1900 to today.'

const answers = async () => ({
  ok: true,
  status: 200,
  json: async () => ({ now: Date.parse('2026-10-01T12:00:00Z') }),
})

beforeEach(() => {
  // The clock of the server keeps its answer for the whole app, so each test loads its own.
  vi.resetModules()
  updateOwnIdentity.mockReset()
  updateOwnIdentity.mockResolvedValue({ success: true, savedAt: 0 })
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const pass = () => act(async () => void (await vi.advanceTimersByTimeAsync(10)))

async function saveDate(browserNow: string, date: string, server: () => Promise<unknown>) {
  vi.setSystemTime(new Date(browserNow))
  vi.stubGlobal('fetch', server)
  const { EditNameForm } = await import('./edit-name-form')
  render(<EditNameForm currentName="Ada" dateOfBirth={{ current: '1990-05-04' }} />)
  await pass()
  fireEvent.change(screen.getByLabelText('Date of birth'), { target: { value: date } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await pass()
}

describe('the date of birth in the settings form', () => {
  it("refuses the server's tomorrow when the browser's clock is one day ahead", async () => {
    await saveDate('2026-10-02T12:00:00Z', SERVER_TOMORROW, answers)

    expect(screen.getByRole('alert')).toHaveTextContent(RULE)
    expect(updateOwnIdentity).not.toHaveBeenCalled()
  })

  it("sends the server's today when the browser's clock is one day behind", async () => {
    await saveDate('2026-09-30T12:00:00Z', SERVER_TODAY, answers)

    expect(updateOwnIdentity).toHaveBeenCalledWith({ dateOfBirth: SERVER_TODAY })
  })

  it('leaves the upper limit to the server while the server has not answered', async () => {
    await saveDate('2026-09-30T12:00:00Z', SERVER_TODAY, () => new Promise(() => {}))

    expect(updateOwnIdentity).toHaveBeenCalledWith({ dateOfBirth: SERVER_TODAY })
  })

  it('refuses a date before 1900 while the server has not answered', async () => {
    await saveDate('2026-10-01T12:00:00Z', '1899-12-31', () => new Promise(() => {}))

    expect(screen.getByRole('alert')).toHaveTextContent(RULE)
    expect(updateOwnIdentity).not.toHaveBeenCalled()
  })
})
