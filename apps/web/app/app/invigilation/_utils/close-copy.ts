import { plural } from '@/app/app/admin/internal-exams/sittings/_utils/plural'

export function notStartedText(n: number): string {
  return `${plural(n, 'exam')} ${n === 1 ? 'has' : 'have'} not started`
}

export function closeDialogText({
  notStarted,
  unstarted,
}: Readonly<{ notStarted: number; unstarted: number }>): string {
  const parts = [
    notStarted > 0
      ? `${notStartedText(notStarted)}: ${notStarted === 1 ? 'it' : 'they'} will be marked absent.`
      : '',
    unstarted > 0 ? `${plural(unstarted, 'unstarted code')} will be voided.` : '',
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' ') : 'Close this sitting?'
}
