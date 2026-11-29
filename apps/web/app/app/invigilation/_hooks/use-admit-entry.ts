import { useRef, useState } from 'react'
import { admitEntry } from '../actions/admit-entry'

type Args = {
  entryId: string
  sittingId: string
  onError: (message: string | null) => void
}

export function useAdmitEntry({ entryId, sittingId, onError }: Args) {
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false)

  const admit = async () => {
    if (inFlight.current) return
    inFlight.current = true
    setPending(true)
    try {
      const result = await admitEntry({ entryId, sittingId })
      onError(result.success ? null : result.error)
    } catch {
      onError('Service error. Please try again.')
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }
  return { pending, admit }
}
