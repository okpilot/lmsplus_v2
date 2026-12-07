import { SubjectsLoadFailedAlert } from './subjects-load-failed-alert'

/** Topic-column slot shown in place of the tree when the topics read failed. */
export function TopicsFailedColumn({
  onRetry,
  pending,
}: Readonly<{ onRetry: () => void; pending?: boolean }>) {
  return (
    <div className="lg:col-start-2 lg:row-start-1 lg:row-span-2">
      <SubjectsLoadFailedAlert
        message="Topics could not be loaded."
        onRetry={onRetry}
        pending={pending}
      />
    </div>
  )
}
