'use client'

import { useState } from 'react'
import { CardList } from '@/components/ui/card'
import { VFR_RT_SUBJECT_CODE } from '@/lib/vfr-rt/parts-config'
import { VFR_RT_TEXT } from '@/lib/vfr-rt/texts'
import type { SubjectWithConfig } from '../types'
import type { VfrRtConfigView } from '../vfr-rt-queries'
import { ConfigFormDialog } from './config-form-dialog'
import { SubjectConfigCard } from './subject-config-card'
import { VfrRtConfigDialog } from './vfr-rt-config-dialog'

type Props = { subjects: SubjectWithConfig[]; vfrRt?: VfrRtConfigView | null }

function vfrRtSummary(subject: SubjectWithConfig, view: VfrRtConfigView | null | undefined) {
  if (subject.code !== VFR_RT_SUBJECT_CODE || !subject.config) return undefined
  const fixed = VFR_RT_TEXT.summary
  return view?.pools ? `${view.pools.total} Q · ${fixed}` : fixed
}

export function ExamConfigPageShell({ subjects, vfrRt }: Readonly<Props>) {
  const [editingSubject, setEditingSubject] = useState<SubjectWithConfig | null>(null)
  const close = (open: boolean) => {
    if (!open) setEditingSubject(null)
  }

  return (
    <>
      {subjects.length > 0 && (
        <CardList>
          {subjects.map((subject) => (
            <SubjectConfigCard
              key={subject.id}
              subject={subject}
              summary={vfrRtSummary(subject, vfrRt)}
              onEdit={() => setEditingSubject(subject)}
            />
          ))}
        </CardList>
      )}

      {editingSubject?.code === VFR_RT_SUBJECT_CODE && (
        <VfrRtConfigDialog
          key={editingSubject.id}
          subject={editingSubject}
          view={vfrRt ?? null}
          open={true}
          onOpenChange={close}
        />
      )}
      {editingSubject && editingSubject.code !== VFR_RT_SUBJECT_CODE && (
        <ConfigFormDialog
          key={editingSubject.id}
          subject={editingSubject}
          open={true}
          onOpenChange={close}
        />
      )}
    </>
  )
}
