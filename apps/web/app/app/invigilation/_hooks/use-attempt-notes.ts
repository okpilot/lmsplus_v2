import { useEffect, useRef, useState } from 'react'
import { type AttemptNote, NotesResponseSchema } from '../_utils/notes'

export type NotesState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'loaded'; notes: AttemptNote[]; totalCount: number }
  | { status: 'error'; gone: boolean }

type Fetched = { kind: 'ok'; state: NotesState } | { kind: 'status'; status: number }

const UNAUTHORIZED_LIMIT = 2
const ERROR: NotesState = { status: 'error', gone: false }

async function fetchNotes(sessionId: string, signal: AbortSignal): Promise<Fetched> {
  const res = await fetch(`/api/invigilation/attempt-notes?sessionId=${sessionId}`, {
    signal,
    cache: 'no-store',
  })
  if (res.status !== 200) return { kind: 'status', status: res.status }
  const parsed = NotesResponseSchema.safeParse(await res.json())
  if (!parsed.success) return { kind: 'status', status: 500 }
  return { kind: 'ok', state: { status: 'loaded', ...parsed.data } }
}

/** Notes of one attempt; fetches only when `load`/`reload` is called from an event handler. */
export function useAttemptNotes(sessionId: string) {
  const [state, setState] = useState<NotesState>({ status: 'idle' })
  const controller = useRef<AbortController | null>(null)
  const unauthorized = useRef(0)
  const reloaded = useRef(false)

  const reloadPage = () => {
    if (reloaded.current) return
    reloaded.current = true
    window.location.reload()
  }
  const settle = (r: Fetched): NotesState => {
    unauthorized.current = r.kind === 'status' && r.status === 401 ? unauthorized.current + 1 : 0
    if (r.kind === 'ok') return r.state
    if (r.status === 403 || unauthorized.current >= UNAUTHORIZED_LIMIT) reloadPage()
    return r.status === 404 ? { status: 'error', gone: true } : ERROR
  }
  const start = async (showLoading: boolean) => {
    controller.current?.abort()
    const mine = new AbortController()
    controller.current = mine
    if (showLoading) setState({ status: 'loading' })
    try {
      const result = await fetchNotes(sessionId, mine.signal)
      if (!mine.signal.aborted) setState(settle(result))
    } catch {
      if (mine.signal.aborted) return
      unauthorized.current = 0
      setState(ERROR)
    }
  }
  const reset = () => {
    controller.current?.abort()
    setState({ status: 'idle' })
  }

  useEffect(() => () => controller.current?.abort(), [])

  return { state, load: () => start(true), reload: () => start(false), reset }
}
