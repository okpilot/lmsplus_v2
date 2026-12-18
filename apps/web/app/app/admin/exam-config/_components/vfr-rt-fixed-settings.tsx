import { Heading } from '@/components/ui/heading'
import type { VfrRtPools } from '@/lib/queries/vfr-rt-pools'
import { VFR_RT_P3_PER_SUBTOPIC } from '@/lib/vfr-rt/parts-config'
import { VFR_RT_TEXT } from '@/lib/vfr-rt/texts'

type Props = { pools: VfrRtPools | null }

export function VfrRtFixedSettings({ pools }: Readonly<Props>) {
  return (
    <div className="space-y-stack-lg">
      <Heading level={3}>Fixed exam settings</Heading>
      <p className="text-caption text-muted-foreground">
        The VFR RT exam format sets these values. You cannot change them here.
      </p>
      <ul className="space-y-1 text-label">
        <li>{VFR_RT_TEXT.timeLimit}</li>
        {pools && (
          <li>
            {`Questions: ${pools.total}. Part 1: ${pools.p1.need}. Part 2: ${pools.p2.need}. Part 3: ${VFR_RT_P3_PER_SUBTOPIC} from each of ${pools.p3.subtopics.length} sub-topics.`}
          </li>
        )}
        <li>{VFR_RT_TEXT.passMark}</li>
      </ul>
    </div>
  )
}
