import { useRef, useState } from 'react'

export type ConfirmWhich = 'start' | 'close'
type Result = { success: true } | { success: false; error: string }

export function useConfirmAction(call: (which: ConfirmWhich) => Promise<Result>) {
  const [confirm, setConfirm] = useState<ConfirmWhich | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const epoch = useRef(0)
  const inFlight = useRef(false)

  const open = (which: ConfirmWhich) => {
    if (inFlight.current) return
    epoch.current += 1
    setError(null)
    setConfirm(which)
  }
  const close = () => {
    epoch.current += 1
    setConfirm(null)
    setError(null)
  }
  const dismiss = () => {
    if (inFlight.current) return
    close()
  }
  const run = async (which: ConfirmWhich) => {
    if (inFlight.current) return
    const token = epoch.current
    setError(null)
    inFlight.current = true
    setPending(true)
    try {
      const result = await call(which)
      if (result.success) {
        if (token === epoch.current) close()
      } else if (token === epoch.current) setError(result.error)
    } catch {
      if (token === epoch.current) setError('Service error. Please try again.')
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }
  return { confirm, open, dismiss, error, pending, run }
}
