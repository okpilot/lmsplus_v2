import { Heading } from '@/components/ui/heading'
import { vfrRtPartLine, vfrRtSubtopicLine } from '@/lib/queries/vfr-rt-pools'
import type { VfrRtConfigView } from '../vfr-rt-queries'

type Props = { view: VfrRtConfigView | null }

type Line = { text: string; short: boolean }

function poolLines(pools: NonNullable<VfrRtConfigView['pools']>): Line[] {
  const lines: Line[] = []
  for (const [part, pool] of [
    [1, pools.p1],
    [2, pools.p2],
  ] as const) {
    if (!pool.found) continue
    const short = pool.have < pool.need
    lines.push({ text: `${short ? 'Short: ' : ''}${vfrRtPartLine(part, pool)}`, short })
  }
  for (const s of pools.p3.subtopics) {
    const short = s.have < s.need
    lines.push({ text: `${short ? 'Short: ' : ''}${vfrRtSubtopicLine(s)}`, short })
  }
  return lines
}

function Message({ children }: Readonly<{ children: string }>) {
  return <p className="text-label text-danger">{children}</p>
}

export function VfrRtPoolStatus({ view }: Readonly<Props>) {
  let body: React.ReactNode
  if (!view) {
    body = <Message>Failed to check VFR RT question pools</Message>
  } else if (!view.pools) {
    body = <Message>The VFR RT part settings saved for this school are not valid.</Message>
  } else {
    const missing = view.shortfalls.filter((line) => !line.startsWith('Short:'))
    body = (
      <>
        <ul className="space-y-1 text-caption">
          {poolLines(view.pools).map((line) => (
            <li key={line.text} className={line.short ? 'text-danger' : 'text-muted-foreground'}>
              {line.text}
            </li>
          ))}
        </ul>
        {missing.map((line) => (
          <Message key={line}>{line}</Message>
        ))}
        {view.shortfalls.length === 0 && (
          <p className="text-label text-success">All question pools are full.</p>
        )}
      </>
    )
  }

  return (
    <div className="space-y-stack-lg border-t border-border pt-4">
      <Heading level={3}>Question pools</Heading>
      {body}
    </div>
  )
}
