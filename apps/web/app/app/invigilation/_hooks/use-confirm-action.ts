import { useState } from 'react'

export type ConfirmWhich = 'start' | 'close'
type Result = { success: true } | { success: false; error: string }

export function useConfirmAction(call: (which: ConfirmWhich) => Promise<Result>) {
  const [confirm, setConfirm] = useState<ConfirmWhich | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const dismiss = () => {
    setConfirm(null)
    setError(null)
  }
  const run = async (which: ConfirmWhich) => {
    setPending(true)
    try {
      const result = await call(which)
      if (result.success) dismiss()
      else setError(result.error)
    } catch {
      setError('Service error. Please try again.')
    } finally {
      setPending(false)
    }
  }
  return { confirm, open: setConfirm, dismiss, error, pending, run }
}
