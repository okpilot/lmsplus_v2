import { ProblemAlert } from '../../session/_components/save-line'

type ActionStoppedProps = {
  /** Id of `unavailable`, for the buttons that it explains. */
  id: string
  /** Why the actions are not available, or null when they are. */
  unavailable: string | null
  /** The last action stopped because the connection was lost or slow. */
  stopped?: boolean
}

/** Why Submit, Save for Later and Discard cannot run now, or that the last press was stopped. */
export function ActionStopped({ id, unavailable, stopped }: Readonly<ActionStoppedProps>) {
  if (unavailable) {
    return (
      <p id={id} className="mt-4 text-caption text-muted-foreground">
        {unavailable}
      </p>
    )
  }
  if (!stopped) return null
  return (
    <div className="mt-4">
      <ProblemAlert>Stopped: the connection was lost or slow. Press the button again.</ProblemAlert>
    </div>
  )
}
