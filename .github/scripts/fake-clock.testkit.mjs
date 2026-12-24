// Shared by the tests of the scripts that send a failed request to GitHub again.
import assert from 'node:assert/strict'
import { syncBuiltinESMExports } from 'node:module'

/** Answers the n-th call with the n-th of `answers`, then repeats the last one. */
export function inTurn(...answers) {
  let calls = 0
  const next = () => answers[Math.min(calls++, answers.length - 1)]()
  return { next, calls: () => calls }
}

/** Runs `start()` with a fake clock that moves until the run ends. Returns what the run returns. */
export async function onFakeClock(t, start) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  // The scripts import their timer by name: only this call puts the fake clock behind that name.
  syncBuiltinESMExports()
  try {
    let end
    start().then(
      (value) => {
        end = { value }
      },
      (error) => {
        end = { error }
      },
    )
    // Real time, only to end a run that hangs.
    const deadline = Date.now() + 20_000
    while (!end && Date.now() < deadline) {
      await new Promise((resolve) => setImmediate(resolve))
      t.mock.timers.tick(1000)
    }
    assert.ok(end, 'the run did not end')
    if ('error' in end) throw end.error
    return end.value
  } finally {
    t.mock.timers.reset()
    syncBuiltinESMExports()
  }
}
