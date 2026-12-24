import { CircleAlert, CircleCheck, CloudUpload } from 'lucide-react'
import type { SaveState } from '@/app/_hooks/use-retrying-save'
import { isSignInError } from '@/app/app/quiz/actions/progress-error-messages'
import { FieldError } from '@/components/ui/field-error'
import { Link } from '@/components/ui/link'
import { formatUtc } from '@/lib/utils/format-utc'

type LineProps = {
  id?: string
  state: SaveState
  /** True while the form holds values that are not saved. */
  unsaved: boolean
  unsavedText?: string
}

function lineOf({ state, unsaved, unsavedText = 'Changes not saved' }: Readonly<LineProps>) {
  if (state.kind === 'saving') return { Icon: CloudUpload, text: 'Saving…' }
  if (state.kind === 'retrying') {
    return {
      Icon: CircleAlert,
      text: 'Not saved yet. Check your connection. The app tries again on its own.',
    }
  }
  if (state.kind === 'slow') {
    return {
      Icon: CircleAlert,
      text: 'Not saved yet. This takes longer than usual. Check your connection.',
    }
  }
  if (unsaved) return { Icon: CircleAlert, text: unsavedText }
  if (state.kind === 'saved') {
    const time = formatUtc(state.at, { hour: '2-digit', minute: '2-digit' })
    return { Icon: CircleCheck, text: `Saved ${time}` }
  }
  return { Icon: CircleCheck, text: 'All changes saved' }
}

/** The fixed line with the save state of a form. */
export function SaveStateLine(props: Readonly<LineProps>) {
  const { Icon, text } = lineOf(props)
  return (
    <p
      id={props.id}
      role="status"
      className="flex items-start gap-2 text-caption text-muted-foreground"
    >
      <Icon className="mt-0.5 size-icon-sm shrink-0" aria-hidden="true" />
      {text}
    </p>
  )
}

/** The reason why a save was refused. An expired sign-in gets the way to a new one. */
export function SaveError({ state }: Readonly<{ state: SaveState }>) {
  if (state.kind !== 'refused') return null
  return (
    <FieldError role="alert">
      <span>
        {state.error} {isSignInError(state.error) ? <Link href="/">Sign in</Link> : null}
      </span>
    </FieldError>
  )
}
