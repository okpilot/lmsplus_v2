function cueText({
  saved,
  changing,
  saving,
}: Readonly<{ saved: boolean; changing: boolean; saving?: string | null }>) {
  if (changing) return saved ? 'Your saved answer counts until you confirm a new one.' : ''
  if (saving) return saving
  return saved ? 'Answer saved' : ''
}

/** Under the options: the sending text while a save is in flight, "Answer saved" once it landed. */
export function AnswerSavedCue({
  saved,
  changing = false,
  saving = null,
}: Readonly<{ saved: boolean; changing?: boolean; saving?: string | null }>) {
  return (
    <p
      role="status"
      tabIndex={-1}
      data-testid="answer-saved-cue"
      className="mt-2 min-h-5 text-caption text-muted-foreground"
    >
      {cueText({ saved, changing, saving })}
    </p>
  )
}
