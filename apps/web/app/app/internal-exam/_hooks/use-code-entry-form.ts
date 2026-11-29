import { useState } from 'react'
import { type DeclarationVersion, declarationFor } from '../_utils/declaration'
import type { AvailableInternalExam } from '../queries'
import { useCodeEntryStart } from './use-code-entry-start'

export const CODE_LENGTH = 8
// Crockford-style alphabet shared with the issue-code RPC (no I/O/0/1).
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const ALLOWED_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`)

export function sanitize(input: string): string {
  const upper = input.toUpperCase()
  let out = ''
  for (const ch of upper) {
    if (CODE_ALPHABET.includes(ch)) out += ch
    if (out.length >= CODE_LENGTH) break
  }
  return out
}

type Declaration = ReturnType<typeof declarationFor>

export function canStartExam(input: {
  code: string
  hasSitting: boolean
  declaration: Declaration | null
  accepted: boolean
}): boolean {
  if (!ALLOWED_RE.test(input.code)) return false
  return !input.hasSitting || (input.declaration !== null && input.accepted)
}

function useAcceptedDeclaration(declaration: Declaration | null) {
  const [acceptedVersion, setAcceptedVersion] = useState<DeclarationVersion | null>(null)
  const accepted = declaration !== null && acceptedVersion === declaration.version
  function setAccepted(next: boolean) {
    setAcceptedVersion(next && declaration ? declaration.version : null)
  }
  return { accepted, setAccepted }
}

type StartState = ReturnType<typeof useCodeEntryStart>

type HandlerOptions = {
  code: string
  canStart: boolean
  startState: StartState
  setCode: (code: string) => void
  setAccepted: (next: boolean) => void
  onOpenChange: (open: boolean) => void
}

function useCodeEntryHandlers(o: HandlerOptions) {
  const { setError, isPending, start, reset } = o.startState

  function handleClose(next: boolean) {
    if (!next && isPending) return
    if (!next) {
      o.setCode('')
      reset()
    }
    o.onOpenChange(next)
  }

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!ALLOWED_RE.test(o.code)) {
      setError(`Code must be ${CODE_LENGTH} characters (letters and digits, no I/O/0/1).`)
      return
    }
    if (!o.canStart) return
    start()
  }

  function handleAcceptedChange(next: boolean) {
    reset()
    o.setAccepted(next)
  }

  function handleCodeChange(next: string) {
    reset()
    o.setCode(next)
  }

  return { handleClose, handleSubmit, handleAcceptedChange, handleCodeChange }
}

export function useCodeEntryForm(
  row: AvailableInternalExam,
  onOpenChange: (open: boolean) => void,
) {
  const [code, setCode] = useState('')
  const mode = row.sitting?.mode ?? null
  const declaration = mode ? declarationFor(mode) : null
  const { accepted, setAccepted } = useAcceptedDeclaration(declaration)
  const startState = useCodeEntryStart(code, accepted ? declaration?.version : undefined)
  const canStart = canStartExam({ code, hasSitting: row.sitting !== null, declaration, accepted })
  const handlers = useCodeEntryHandlers({
    code,
    canStart,
    startState,
    setCode,
    setAccepted,
    onOpenChange,
  })
  return { ...startState, ...handlers, code, mode, accepted, canStart }
}
