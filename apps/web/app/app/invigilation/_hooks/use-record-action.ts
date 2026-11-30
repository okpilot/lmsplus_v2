import { useRef, useState } from 'react'

type Result = { success: true } | { success: false; error: string }
type RunArgs<T> = [T] extends [void] ? [] : [input: T]

/** One in-flight write with pending and error state; `reset` drops a late result. */
export function useRecordAction<T = void>(call: (input: T) => Promise<Result>) {
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false)
  const epoch = useRef(0)

  const reset = () => {
    epoch.current += 1
    setError(null)
  }
  const run = async (...args: RunArgs<T>): Promise<void> => {
    if (inFlight.current) return
    inFlight.current = true
    const mine = epoch.current
    setError(null)
    setPending(true)
    try {
      const result = await call(args[0] as T)
      if (mine === epoch.current) setError(result.success ? null : result.error)
    } catch (error) {
      console.error('[useRecordAction] action failed:', error)
      if (mine === epoch.current) setError('Service error. Please try again.')
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }
  return { pending, error, run, reset }
}
