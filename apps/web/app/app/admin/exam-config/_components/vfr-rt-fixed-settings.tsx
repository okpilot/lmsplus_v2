import { Heading } from '@/components/ui/heading'
import type { VfrRtPools } from '@/lib/queries/vfr-rt-pools'

type Props = { pools: VfrRtPools | null }

export function VfrRtFixedSettings({ pools }: Readonly<Props>) {
  return (
    <div className="space-y-stack-lg">
      <Heading level={3}>Fixed exam settings</Heading>
      <p className="text-caption text-muted-foreground">
        The VFR RT exam format sets these values. You cannot change them here.
      </p>
      <ul className="space-y-1 text-label">
        <li>Time limit: 30 minutes</li>
        {pools && (
          <li>
            {`Questions: ${pools.total}. Part 1: ${pools.p1.need}. Part 2: ${pools.p2.need}. Part 3: 2 from each of ${pools.p3.subtopics.length} sub-topics.`}
          </li>
        )}
        <li>Pass: 75 % or more in each part.</li>
      </ul>
    </div>
  )
}
