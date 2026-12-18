'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { LoadingButton } from '@/components/ui/loading-button'
import { Switch } from '@/components/ui/switch'
import { VFR_RT_TEXT } from '@/lib/vfr-rt/texts'
import { saveVfrRtExamConfig } from '../actions/save-vfr-rt-exam-config'
import type { SubjectWithConfig } from '../types'
import type { VfrRtConfigView } from '../vfr-rt-queries'
import { saveBlock } from './vfr-rt-dialog-state'
import { VfrRtFixedSettings } from './vfr-rt-fixed-settings'
import { VfrRtPoolStatus } from './vfr-rt-pool-status'

type Props = {
  subject: SubjectWithConfig
  view: VfrRtConfigView | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function VfrRtConfigDialog({ subject, view, open, onOpenChange }: Readonly<Props>) {
  const hasRow = subject.config !== null
  const [enabled, setEnabled] = useState(subject.config?.enabled ?? false)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const block = saveBlock({ enabled, hasRow, view })

  function handleSubmit() {
    setError(null)
    startTransition(async () => {
      let message: string | null = null
      try {
        const result = await saveVfrRtExamConfig({ subjectId: subject.id, enabled })
        if (result.success) {
          toast.success('Exam configuration saved')
          onOpenChange(false)
          return
        }
        message = result.error
      } catch {
        message = 'Failed to save exam configuration'
      }
      setError(message)
      toast.error(message)
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-(--dialog-scroll-h) max-w-dialog-wide overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{subject.name}</DialogTitle>
          <DialogDescription className="sr-only">
            Turn exam mode on or off for VFR RT. The exam settings are fixed.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Switch id="enabled" checked={enabled} onCheckedChange={setEnabled} />
              <Label htmlFor="enabled" className="font-medium text-foreground">
                Enable exam mode for this subject
              </Label>
            </div>
            {block.shortPools && (
              <p className="text-caption text-danger">{VFR_RT_TEXT.cannotTurnOn}</p>
            )}
          </div>
          <VfrRtFixedSettings pools={view?.pools ?? null} />
          <VfrRtPoolStatus view={view} />
        </div>

        <DialogFooter>
          {block.reason && <p className="text-caption text-muted-foreground">{block.reason}</p>}
          {error && (
            <p role="alert" className="text-caption text-danger">
              {error}
            </p>
          )}
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={isPending}
          >
            Cancel
          </Button>
          <LoadingButton
            type="button"
            onClick={handleSubmit}
            disabled={block.disabled}
            loading={isPending}
            loadingText="Saving..."
          >
            Save Config
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
