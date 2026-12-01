import { useRef, useState } from 'react'

export type ConfirmWhich = 'start' | 'close'
type Result = { success: true } | { success: false; error: string }

export function useConfirmAction(call: (which: ConfirmWhich) => Promise<Result>) {
  const [confirm, setConfirm] = useState<ConfirmWhich | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const inFlight = useRef(false)
  const token = useRef(0)

  const open = (which: ConfirmWhich) => {
    if (inFlight.current) return
    setError(null)
    setConfirm(which)
  }
  const close = () => {
    setConfirm(null)
    setError(null)
  }
  const dismiss = () => {
    token.current += 1
    close()
  }
  const run = async (which: ConfirmWhich) => {
    if (inFlight.current) return
    setError(null)
    inFlight.current = true
    const mine = token.current
    setPending(true)
    try {
      const result = await call(which)
      if (mine === token.current) {
        if (result.success) close()
        else setError(result.error)
      }
    } catch {
      if (mine === token.current) setError('Service error. Please try again.')
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }
  return { confirm, open, dismiss, error, pending, run }
}
