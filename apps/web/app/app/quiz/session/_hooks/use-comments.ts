'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import { createComment, deleteComment } from '../../actions/comments'
import { CommentsResponseSchema, type QuestionComment } from '../_utils/comments-response'
import { markRunnerExiting } from '../_utils/runner-exit'

const LOAD_ERROR = 'Failed to load comments.'
const SIGNED_OUT_ERROR = 'Your session has expired. Reload the page.'
const UNAUTHORIZED_LIMIT = 2

type Fetched = { kind: 'ok'; comments: QuestionComment[] } | { kind: 'status'; status: number }

type Refs = {
  controller: AbortController | null
  unauthorized: number
  reloaded: boolean
  questionId: string
}

type Sinks = {
  setComments: (c: QuestionComment[]) => void
  setError: (e: string | null) => void
  done: () => void
}

async function fetchComments(questionId: string, signal: AbortSignal): Promise<Fetched> {
  const res = await fetch(`/api/quiz/comments?questionId=${questionId}`, {
    signal,
    cache: 'no-store',
  })
  if (res.status !== 200) return { kind: 'status', status: res.status }
  const parsed = CommentsResponseSchema.safeParse(await res.json())
  if (!parsed.success) return { kind: 'status', status: 500 }
  return { kind: 'ok', comments: parsed.data.comments }
}

function settle(r: Fetched, refs: Refs, { setComments, setError }: Sinks) {
  refs.unauthorized = r.kind === 'status' && r.status === 401 ? refs.unauthorized + 1 : 0
  if (r.kind === 'ok') {
    setComments(r.comments)
    return
  }
  if ((r.status === 403 || refs.unauthorized >= UNAUTHORIZED_LIMIT) && !refs.reloaded) {
    refs.reloaded = true
    markRunnerExiting()
    window.location.reload()
  }
  setError(r.status === 401 ? SIGNED_OUT_ERROR : LOAD_ERROR)
}

async function fetchInto(questionId: string, refs: Refs, sinks: Sinks) {
  refs.controller?.abort()
  const mine = new AbortController()
  refs.controller = mine
  try {
    const result = await fetchComments(questionId, mine.signal)
    if (mine.signal.aborted || refs.questionId !== questionId) return
    settle(result, refs, sinks)
  } catch {
    if (mine.signal.aborted || refs.questionId !== questionId) return
    refs.unauthorized = 0
    sinks.setError(LOAD_ERROR)
  } finally {
    if (refs.controller === mine) {
      refs.controller = null
      sinks.done()
    }
  }
}

/** Comments of one question; reads only when `load` is called from an event handler. */
export function useComments(questionId: string) {
  const [comments, setComments] = useState<QuestionComment[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [forQuestion, setForQuestion] = useState(questionId)
  const refs = useRef<Refs>({ controller: null, unauthorized: 0, reloaded: false, questionId })

  useLayoutEffect(() => {
    refs.current.questionId = questionId
    return () => refs.current.controller?.abort()
  }, [questionId])

  if (forQuestion !== questionId) {
    setForQuestion(questionId)
    setComments([])
    setError(null)
    setIsLoading(false)
  }

  const load = () => {
    if (questionId !== refs.current.questionId) return
    setError(null)
    setIsLoading(true)
    fetchInto(questionId, refs.current, {
      setComments,
      setError,
      done: () => setIsLoading(false),
    })
  }

  const applyWrite = (change: (prev: QuestionComment[]) => QuestionComment[]) => {
    setComments(change)
    if (refs.current.controller !== null) load()
  }

  const addComment = async (body: string) => {
    const result = await createComment({ questionId, body })
    if (refs.current.questionId !== questionId) return result.success
    if (result.success) {
      const added = result.comment as QuestionComment
      applyWrite((prev) => (prev.some((c) => c.id === added.id) ? prev : [...prev, added]))
      return true
    }
    setError(result.error)
    return false
  }

  const removeComment = async (commentId: string) => {
    const result = await deleteComment({ commentId })
    if (refs.current.questionId !== questionId) return result.success
    if (result.success) {
      applyWrite((prev) => prev.filter((c) => c.id !== commentId))
      return true
    }
    setError(result.error)
    return false
  }

  return { comments, isLoading, error, addComment, removeComment, load }
}

export type QuestionComments = Omit<ReturnType<typeof useComments>, 'load'>
