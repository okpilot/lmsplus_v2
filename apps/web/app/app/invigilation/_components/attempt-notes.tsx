'use client'

import { type RefObject, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { SittingStatus } from '@/lib/utils/sitting-status'
import type { NotesState } from '../_hooks/use-attempt-notes'
import {
  type AttemptNote,
  canModifyRecord,
  editedCaption,
  isStale,
  noteTime,
} from '../_utils/notes'
import type { Viewer } from '../[sittingId]/load-sitting-view'
import { deleteAttemptNote } from '../actions/delete-attempt-note'
import { editAttemptNote } from '../actions/edit-attempt-note'
import type { RosterRow } from '../queries'
import { AttemptDialog } from './attempt-dialog'
import { DeleteRecordButton } from './delete-record-button'

type Props = {
  row: Pick<RosterRow, 'noteCount'>
  sittingId: string
  status: SittingStatus | null
  viewer: Viewer | null
  state: NotesState
  reloading?: boolean
  load: () => Promise<void>
  reload: () => Promise<void>
}

const GONE = 'This attempt is no longer in your sitting. Reload the page.'

type ItemProps = {
  note: AttemptNote
  sittingId: string
  canModify: boolean
  reload: () => Promise<void>
  panelRef: RefObject<HTMLElement | null>
}

function EditNote({ note, sittingId, reload }: Readonly<Omit<ItemProps, 'canModify'>>) {
  const [editing, setEditing] = useState(false)
  const editRef = useRef<HTMLButtonElement>(null)
  return (
    <>
      <Button
        ref={editRef}
        type="button"
        variant="ghost"
        size="sm"
        className="text-caption"
        onClick={() => setEditing(true)}
      >
        Edit
      </Button>
      <AttemptDialog
        key={note.text}
        mode="edit"
        open={editing}
        onOpenChange={setEditing}
        description="Visible to staff only. Saving replaces the current text."
        initialText={note.text}
        call={({ text }) => editAttemptNote({ noteId: note.id, sittingId, text })}
        onDone={() => void reload()}
        finalFocus={editRef}
        textareaId={`edit-note-${note.id}`}
      />
    </>
  )
}

function DeleteNote({ note, sittingId, reload, panelRef }: Readonly<Omit<ItemProps, 'canModify'>>) {
  return (
    <DeleteRecordButton
      label="Delete"
      title="Delete note?"
      description="The note is removed from the list for all staff."
      confirmLabel="Delete note"
      finalFocus={panelRef}
      run={async () => {
        const result = await deleteAttemptNote({ noteId: note.id, sittingId })
        if (result.success) void reload()
        return result
      }}
    />
  )
}

function NoteControls(props: Readonly<Omit<ItemProps, 'canModify'>>) {
  return (
    <span className="inline-flex items-center">
      <EditNote {...props} />
      <DeleteNote {...props} />
    </span>
  )
}

function NoteItem({ note, sittingId, canModify, reload, panelRef }: Readonly<ItemProps>) {
  const edited = editedCaption(note.editedAt, note.editedByName)
  return (
    <li className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-2 text-caption text-muted-foreground">
        <span>{`${noteTime(note.createdAt)} · ${note.authorName}`}</span>
        {canModify && (
          <NoteControls note={note} sittingId={sittingId} reload={reload} panelRef={panelRef} />
        )}
      </div>
      <p className="whitespace-pre-wrap min-w-0 wrap-anywhere text-body text-foreground">
        {note.text}
      </p>
      {edited && <p className="text-caption text-muted-foreground">{edited}</p>}
    </li>
  )
}

function Refresh({ onClick }: Readonly<{ onClick: () => void }>) {
  return (
    <p className="text-caption text-muted-foreground">
      Notes changed.{' '}
      <Button type="button" variant="ghost" size="sm" onClick={onClick}>
        Refresh
      </Button>
    </p>
  )
}

function Failed({ gone, onRetry }: Readonly<{ gone: boolean; onRetry: () => void }>) {
  if (gone) return <p className="text-caption text-muted-foreground">{GONE}</p>
  return (
    <p className="text-caption text-muted-foreground">
      Could not load notes.{' '}
      <Button type="button" variant="ghost" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </p>
  )
}

type ListProps = Pick<Props, 'row' | 'sittingId' | 'status' | 'viewer' | 'reload' | 'reloading'> & {
  notes: AttemptNote[]
  totalCount: number
}

function NoteList(props: Readonly<ListProps>) {
  const { notes, totalCount, row, sittingId, status, viewer, reload, reloading } = props
  const panelRef = useRef<HTMLDivElement>(null)
  return (
    <div ref={panelRef} tabIndex={-1} className="space-y-2 outline-none">
      {notes.length === 0 ? (
        <p>No notes.</p>
      ) : (
        <ul className="space-y-2">
          {notes.map((n) => (
            <NoteItem
              key={n.id}
              note={n}
              sittingId={sittingId}
              canModify={canModifyRecord(viewer, n.authorId, status)}
              reload={reload}
              panelRef={panelRef}
            />
          ))}
        </ul>
      )}
      {totalCount > notes.length && (
        <p className="text-caption text-muted-foreground">{`Showing ${notes.length} of ${totalCount}`}</p>
      )}
      {!reloading && isStale(totalCount, row.noteCount) && (
        <Refresh onClick={() => void reload()} />
      )}
    </div>
  )
}

function LoadingNotes() {
  return (
    <p aria-live="polite" className="text-caption text-muted-foreground">
      Loading notes…
    </p>
  )
}

/** Notes of one attempt, oldest first; the text is fetched on expand, never with the page. */
export function AttemptNotes(props: Readonly<Props>) {
  const { row, state, load, reloading } = props
  if (state.status === 'loading') return <LoadingNotes />
  if (state.status === 'error') return <Failed gone={state.gone} onRetry={() => void load()} />
  if (state.status === 'idle') {
    if (reloading) return <LoadingNotes />
    if (row.noteCount === 0) return <p>No notes.</p>
    return <Refresh onClick={() => void load()} />
  }
  return <NoteList {...props} notes={state.notes} totalCount={state.totalCount} />
}
