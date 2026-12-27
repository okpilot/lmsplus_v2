import { FractionLine } from './fraction-line'

type Props = {
  parts: { correct: number; total: number } | null
}

// Renders an answered question that the reader can no longer read.
export function UnavailableReport({ parts }: Readonly<Props>) {
  return (
    <div className="mt-1 space-y-1 text-caption">
      <p className="text-muted-foreground">This question is no longer available.</p>
      {parts && <FractionLine correct={parts.correct} total={parts.total} noun="part" />}
    </div>
  )
}
