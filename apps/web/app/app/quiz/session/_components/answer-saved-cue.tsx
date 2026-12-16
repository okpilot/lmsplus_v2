function cueText({ saved, changing }: Readonly<{ saved: boolean; changing: boolean }>) {
  if (changing) return 'Your saved answer counts until you confirm a new one.'
  return saved ? 'Answer saved' : ''
}

export function AnswerSavedCue({
  saved,
  changing = false,
}: Readonly<{ saved: boolean; changing?: boolean }>) {
  return (
    <p
      role="status"
      tabIndex={-1}
      data-testid="answer-saved-cue"
      className="mt-2 min-h-5 text-caption text-muted-foreground"
    >
      {cueText({ saved, changing })}
    </p>
  )
}
