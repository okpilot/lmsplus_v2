'use client'

import { type RefObject, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Heading } from '@/components/ui/heading'
import type { SittingStatus } from '@/lib/utils/sitting-status'
import { INCIDENT_CATEGORY_LABEL, incidentTime } from '../_utils/incident-text'
import { canModifyRecord, editedCaption } from '../_utils/notes'
import type { Viewer } from '../[sittingId]/load-sitting-view'
import { deleteSittingIncident } from '../actions/delete-sitting-incident'
import { editSittingIncident } from '../actions/edit-sitting-incident'
import type { IncidentRow, Incidents } from '../incidents-query'
import { DeleteRecordButton } from './delete-record-button'
import { IncidentDialog } from './incident-dialog'

type Props = {
  incidents: Incidents | null
  viewer: Viewer | null
  sittingId: string
  status: SittingStatus | null
}

type ControlProps = {
  incident: IncidentRow
  sittingId: string
  headingRef: RefObject<HTMLElement | null>
}

function EditIncident({ incident, sittingId }: Readonly<Omit<ControlProps, 'headingRef'>>) {
  const [editing, setEditing] = useState(false)
  const editRef = useRef<HTMLButtonElement>(null)
  const { id, category, text } = incident
  const liveKey = `${category}:${text}`
  const [openKey, setOpenKey] = useState(liveKey)
  const dialogKey = editing ? openKey : liveKey
  return (
    <>
      <Button
        ref={editRef}
        type="button"
        variant="ghost"
        size="sm"
        className="text-caption"
        onClick={() => {
          setOpenKey(liveKey)
          setEditing(true)
        }}
      >
        Edit
      </Button>
      <IncidentDialog
        key={dialogKey}
        mode="edit"
        open={editing}
        onOpenChange={setEditing}
        description="Visible to staff only. Saving replaces the current entry."
        initial={{ category, text }}
        call={(input) => editSittingIncident({ incidentId: id, sittingId, ...input })}
        finalFocus={editRef}
        textareaId={`edit-incident-${id}`}
      />
    </>
  )
}

function Controls({ incident, sittingId, headingRef }: Readonly<ControlProps>) {
  return (
    <span className="inline-flex items-center lg:justify-end">
      <EditIncident incident={incident} sittingId={sittingId} />
      <DeleteRecordButton
        label="Delete"
        title="Delete incident?"
        description="The incident is removed from the list for all staff."
        confirmLabel="Delete incident"
        finalFocus={headingRef}
        run={() => deleteSittingIncident({ incidentId: incident.id, sittingId })}
      />
    </span>
  )
}

type ItemProps = ControlProps & { canModify: boolean }

function IncidentItem({ incident, sittingId, headingRef, canModify }: Readonly<ItemProps>) {
  const edited = editedCaption(incident.editedAt, incident.editedByName)
  return (
    <li className="space-y-1 py-2 lg:grid lg:grid-cols-12 lg:gap-x-3 lg:space-y-0">
      <p className="text-caption text-muted-foreground lg:col-span-2">
        {incidentTime(incident.createdAt)}
      </p>
      <p className="text-label lg:col-span-2">{INCIDENT_CATEGORY_LABEL[incident.category]}</p>
      <div className="min-w-0 space-y-1 lg:col-span-4">
        <p className="whitespace-pre-wrap wrap-anywhere text-body text-foreground">
          {incident.text}
        </p>
        {edited && <p className="text-caption text-muted-foreground">{edited}</p>}
      </div>
      <p className="text-caption text-muted-foreground lg:col-span-2">
        {`Logged by ${incident.authorName}`}
      </p>
      <div className="lg:col-span-2">
        {canModify && (
          <Controls incident={incident} sittingId={sittingId} headingRef={headingRef} />
        )}
      </div>
    </li>
  )
}

/** Live incidents of a sitting, newest first, with edit and delete for the author or an admin. */
export function IncidentLog({ incidents, viewer, sittingId, status }: Readonly<Props>) {
  const headingRef = useRef<HTMLDivElement>(null)
  if (incidents === null) {
    return <p className="text-caption text-muted-foreground">Incident log could not be loaded.</p>
  }
  const { rows, totalCount } = incidents
  return (
    <section className="space-y-2">
      <div ref={headingRef} tabIndex={-1} className="outline-none">
        <Heading level={2}>{`Incident log (${totalCount})`}</Heading>
      </div>
      {rows.length === 0 ? (
        <p className="text-body text-muted-foreground">No incidents logged.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <IncidentItem
              key={r.id}
              incident={r}
              sittingId={sittingId}
              headingRef={headingRef}
              canModify={canModifyRecord(viewer, r.authorId, status)}
            />
          ))}
        </ul>
      )}
      {totalCount > rows.length && (
        <p className="text-caption text-muted-foreground">{`Showing ${rows.length} of ${totalCount}`}</p>
      )}
    </section>
  )
}
