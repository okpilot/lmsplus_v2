import { useRef, useTransition } from 'react'
import { toast } from 'sonner'
import { sendLoginInstructions } from '../actions/send-login-instructions'

type UseSendLoginInstructionsOpts = {
  studentId: string
  email: string
  /** Called once the email went out, even if recording the send failed. */
  onSent?: () => void
  /** Called once the send settles, success or failure. */
  onSettled?: () => void
}

/**
 * Sends the login instructions after a confirmed click. `inFlight` stops a second click before
 * React renders again; `isSending` is state, so both clicks would read it as false.
 */
export function useSendLoginInstructions({
  studentId,
  email,
  onSent,
  onSettled,
}: UseSendLoginInstructionsOpts) {
  const [isSending, startSending] = useTransition()
  const inFlight = useRef(false)

  function handleSend() {
    if (inFlight.current) return
    inFlight.current = true
    startSending(async () => {
      try {
        const result = await sendLoginInstructions({ id: studentId })
        if (result.success) {
          toast.success(`Login instructions sent to ${email}`)
          onSent?.()
          return
        }
        toast.error(result.error)
        if (
          result.error === 'Login instructions were emailed but the send could not be recorded.'
        ) {
          onSent?.()
        }
      } catch {
        toast.error('Failed to send login instructions')
      } finally {
        inFlight.current = false
        onSettled?.()
      }
    })
  }

  return { isSending, handleSend }
}
