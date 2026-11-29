'use client'

import { useEffect, useState } from 'react'
import { CardList } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import type { AvailableInternalExam } from '../queries'
import { AvailableRow } from './available-row'
import { CodeEntryModal } from './code-entry-modal'

type Props = {
  rows: AvailableInternalExam[]
  onDialogOpenChange?: (open: boolean) => void
}

export function AvailableTab({ rows, onDialogOpenChange }: Readonly<Props>) {
  const [selected, setSelected] = useState<AvailableInternalExam | null>(null)

  const modalRendered = selected !== null && rows.some((r) => r.id === selected.id)
  const currentRow = selected ? rows.find((r) => r.id === selected.id) : undefined
  const selectedGone = selected !== null && !modalRendered
  useEffect(() => {
    if (selectedGone) setSelected(null)
  }, [selectedGone])

  useEffect(() => {
    if (!modalRendered) return
    onDialogOpenChange?.(true)
    return () => onDialogOpenChange?.(false)
  }, [modalRendered, onDialogOpenChange])

  if (rows.length === 0) {
    return (
      <Empty data-testid="available-empty">
        <EmptyDescription>
          No internal exams available — your administrator will issue you a code when one is ready.
        </EmptyDescription>
      </Empty>
    )
  }

  return (
    <div className="space-y-stack">
      <CardList role="list" data-testid="available-list">
        {rows.map((row) => (
          <AvailableRow key={row.id} row={row} onStart={setSelected} />
        ))}
      </CardList>
      {modalRendered && currentRow && (
        <CodeEntryModal
          open
          onOpenChange={(next) => {
            if (!next) setSelected(null)
          }}
          row={currentRow}
        />
      )}
    </div>
  )
}
