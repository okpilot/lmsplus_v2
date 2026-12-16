'use client'

import {
  START_CONFIRM_TEXT,
  stillWritingText,
} from '@/app/app/admin/internal-exams/sittings/_utils/copy'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import type { SittingStatus } from '@/lib/utils/sitting-status'
import { type ConfirmWhich, useConfirmAction } from '../_hooks/use-confirm-action'
import { closeDialogText, notStartedText } from '../_utils/close-copy'
import { hasSittingActions } from '../_utils/has-sitting-actions'
import { closeSitting } from '../actions/close-sitting'
import { startSitting } from '../actions/start-sitting'

type Props = {
  sittingId: string
  status: SittingStatus
  notDue: boolean
  running: number
  started: number
  notStarted: number
  unstartedCodes: number
}

type Controls = ReturnType<typeof useConfirmAction>

function StartControl({ notDue, c }: Readonly<{ notDue: boolean; c: Controls }>) {
  return (
    <>
      <Button disabled={notDue} onClick={() => c.open('start')}>
        Start sitting
      </Button>
      {notDue && <p className="text-caption text-muted-foreground">Can start on its UTC day.</p>}
      {c.confirm === 'start' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => (o ? c.open('start') : c.dismiss())}
          title="Start sitting?"
          description={START_CONFIRM_TEXT}
          confirmLabel="Start sitting"
          tone="default"
          pending={c.pending}
          error={c.error}
          onConfirm={() => void c.run('start')}
        />
      )}
    </>
  )
}

function CloseControl({
  running,
  started,
  notStarted,
  unstartedCodes,
  c,
}: Readonly<{
  running: number
  started: number
  notStarted: number
  unstartedCodes: number
  c: Controls
}>) {
  return (
    <>
      {running > 0 && (
        <p className="text-caption text-muted-foreground">{stillWritingText(running)}</p>
      )}
      {running === 0 && started > 0 && (
        <div className="text-caption text-muted-foreground">
          <p>All started exams are finished. Close the sitting?</p>
          {notStarted > 0 && <p>{notStartedText(notStarted)}.</p>}
        </div>
      )}
      <Button variant="destructive" disabled={running > 0} onClick={() => c.open('close')}>
        Close sitting
      </Button>
      {c.confirm === 'close' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => (o ? c.open('close') : c.dismiss())}
          title="Close sitting?"
          description={closeDialogText({ notStarted, unstarted: unstartedCodes })}
          confirmLabel="Close sitting"
          pending={c.pending}
          error={c.error}
          onConfirm={() => void c.run('close')}
        />
      )}
    </>
  )
}

export function SittingActions({
  sittingId,
  status,
  notDue,
  running,
  started,
  notStarted,
  unstartedCodes,
}: Readonly<Props>) {
  const c = useConfirmAction((which: ConfirmWhich) =>
    (which === 'start' ? startSitting : closeSitting)({ sittingId }),
  )
  if (!hasSittingActions(status)) return null
  return (
    <div className="flex flex-col items-start gap-1">
      {status === 'scheduled' ? (
        <StartControl notDue={notDue} c={c} />
      ) : (
        <CloseControl
          running={running}
          started={started}
          notStarted={notStarted}
          unstartedCodes={unstartedCodes}
          c={c}
        />
      )}
    </div>
  )
}
