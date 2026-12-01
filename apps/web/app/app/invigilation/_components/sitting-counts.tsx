type Props = {
  candidates: number
  unstartedCodes: number
  running: number
  finished: number
}

export function SittingCounts({ candidates, unstartedCodes, running, finished }: Readonly<Props>) {
  const items = [
    ['Candidates', candidates],
    ['Not started', unstartedCodes],
    ['Running', running],
    ['Finished', finished],
  ] as const
  return (
    <dl className="grid grid-cols-2 gap-stack sm:grid-cols-4">
      {items.map(([label, value]) => (
        <div key={label} className="rounded-card border bg-card p-card">
          <dt className="text-caption text-muted-foreground">{label}</dt>
          <dd className="text-title tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
