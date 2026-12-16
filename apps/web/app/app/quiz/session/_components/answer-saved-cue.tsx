export function AnswerSavedCue({ saved }: Readonly<{ saved: boolean }>) {
  return (
    <p
      role="status"
      data-testid="answer-saved-cue"
      className="min-h-5 text-caption text-muted-foreground"
    >
      {saved ? 'Answer saved' : ''}
    </p>
  )
}
