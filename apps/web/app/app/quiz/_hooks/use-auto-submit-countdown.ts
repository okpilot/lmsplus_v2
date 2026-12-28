import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'

/**
 * Countdown that auto-fires onSubmit after `seconds` ticks.
 * Returns the current countdown value. Fires once and stops. It runs again when a submit ends and
 * did not fail: then nothing was submitted. After it fired, it stays at 0 when a submit fails.
 */
export function useAutoSubmitCountdown(opts: {
  active: boolean
  seconds: number
  submitting: boolean
  /** The last submit failed: its error shows and the button sends it again. */
  failed?: boolean
  onSubmit: () => void
}) {
  const [countdown, setCountdown] = useState(opts.seconds)
  const firedRef = useRef(false)
  const onSubmit = useEffectEvent(opts.onSubmit)
  const rearm = useEffectEvent(() => {
    if (!opts.failed) firedRef.current = false
    else if (firedRef.current) setCountdown(0)
  })

  // The cleanup runs when the submit ends, before the paint and before Effect 1 of the same render.
  useLayoutEffect(() => {
    if (!opts.submitting) return
    setCountdown(opts.seconds)
    return () => rearm()
  }, [opts.submitting, opts.seconds])

  // Effect 1: run the interval while active and not already submitting.
  useEffect(() => {
    if (!opts.active || opts.submitting) return
    if (firedRef.current) return
    setCountdown(opts.seconds)
    const id = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(id)
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(id)
  }, [opts.active, opts.submitting, opts.seconds])

  // Effect 2: fire submit once when countdown reaches 0. Kept separate from the
  // interval effect so the call never happens inside a setState updater
  // (which would trigger the "setState in render" React warning).
  useEffect(() => {
    if (!opts.active || opts.submitting) return
    if (countdown === 0 && !firedRef.current) {
      firedRef.current = true
      onSubmit()
    }
  }, [countdown, opts.active, opts.submitting])

  // Effect 3: reset fire-guard and display when the countdown is deactivated
  // (dialog closed). Separate from Effect 1 so interval cleanup runs
  // independently of reset logic.
  useEffect(() => {
    if (!opts.active) {
      firedRef.current = false
      setCountdown(opts.seconds)
    }
  }, [opts.active, opts.seconds])

  return countdown
}
