'use client'

import { useState } from 'react'
import { START_CONFIRM_TEXT } from '@/app/app/admin/internal-exams/sittings/_utils/copy'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import type { SittingStatus } from '@/lib/utils/sitting-status'
import { closeDialogText } from '../_utils/close-copy'
import { closeSitting } from '../actions/close-sitting'
import { startSitting } from '../actions/start-sitting'

type Props = {
  sittingId: string
  status: SittingStatus
  notDue: boolean
  running: number
  unstartedCodes: number
}

type Which = 'start' | 'close'

export function SittingActions({
  sittingId,
  status,
  notDue,
  running,
  unstartedCodes,
}: Readonly<Props>) {
  const [confirm, setConfirm] = useState<Which | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  if (status !== 'scheduled' && status !== 'open') return null

  const dismiss = () => {
    setConfirm(null)
    setError(null)
  }
  const run = async (which: Which) => {
    setPending(true)
    try {
      const call = which === 'start' ? startSitting : closeSitting
      const result = await call({ sittingId })
      if (result.success) dismiss()
      else setError(result.error)
    } catch {
      setError('Service error. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      {status === 'scheduled' ? (
        <>
          <Button disabled={notDue} onClick={() => setConfirm('start')}>
            Start sitting
          </Button>
          {notDue && (
            <p className="text-caption text-muted-foreground">Can start on its UTC day.</p>
          )}
        </>
      ) : (
        <Button variant="destructive" onClick={() => setConfirm('close')}>
          Close sitting
        </Button>
      )}
      {confirm === 'start' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => (o ? setConfirm('start') : dismiss())}
          title="Start sitting?"
          description={START_CONFIRM_TEXT}
          confirmLabel="Start sitting"
          tone="default"
          pending={pending}
          error={error}
          onConfirm={() => void run('start')}
        />
      )}
      {confirm === 'close' && (
        <ConfirmDialog
          open
          onOpenChange={(o) => (o ? setConfirm('close') : dismiss())}
          title="Close sitting?"
          description={closeDialogText({ running, unstarted: unstartedCodes })}
          confirmLabel="Close sitting"
          pending={pending}
          error={error}
          onConfirm={() => void run('close')}
        />
      )}
    </div>
  )
}
