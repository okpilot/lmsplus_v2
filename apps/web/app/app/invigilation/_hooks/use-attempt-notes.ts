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

type Refs = { controller: AbortController | null; unauthorized: number; reloaded: boolean }

function settle(r: Fetched, refs: Refs): NotesState {
  refs.unauthorized = r.kind === 'status' && r.status === 401 ? refs.unauthorized + 1 : 0
  if (r.kind === 'ok') return r.state
  if ((r.status === 403 || refs.unauthorized >= UNAUTHORIZED_LIMIT) && !refs.reloaded) {
    refs.reloaded = true
    window.location.reload()
  }
  return r.status === 404 ? { status: 'error', gone: true } : ERROR
}

async function fetchInto(sessionId: string, refs: Refs, setState: (s: NotesState) => void) {
  refs.controller?.abort()
  const mine = new AbortController()
  refs.controller = mine
  try {
    const result = await fetchNotes(sessionId, mine.signal)
    if (!mine.signal.aborted) setState(settle(result, refs))
  } catch {
    if (mine.signal.aborted) return
    refs.unauthorized = 0
    setState(ERROR)
  }
}

/** Notes of one attempt; fetches only when `load`/`reload` is called from an event handler. */
export function useAttemptNotes(sessionId: string) {
  const [state, setState] = useState<NotesState>({ status: 'idle' })
  const [forSession, setForSession] = useState(sessionId)
  const refs = useRef<Refs>({ controller: null, unauthorized: 0, reloaded: false })
  const start = (showLoading: boolean) => {
    if (showLoading) setState({ status: 'loading' })
    return fetchInto(sessionId, refs.current, setState)
  }
  const reset = () => {
    refs.current.controller?.abort()
    setState({ status: 'idle' })
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: sessionId re-runs the cleanup to abort the previous session's fetch
  useEffect(() => () => refs.current.controller?.abort(), [sessionId])

  if (forSession !== sessionId) {
    setForSession(sessionId)
    setState({ status: 'idle' })
  }

  return { state, load: () => start(true), reload: () => start(false), reset }
}
