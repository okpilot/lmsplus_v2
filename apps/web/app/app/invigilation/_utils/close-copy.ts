import { plural } from '@/app/app/admin/internal-exams/sittings/_utils/plural'

export function closeDialogText({
  running,
  unstarted,
}: Readonly<{ running: number; unstarted: number }>): string {
  const parts = [
    running > 0
      ? `${plural(running, 'candidate')} ${running === 1 ? 'is' : 'are'} still writing — they keep their time.`
      : '',
    unstarted > 0 ? `${plural(unstarted, 'unstarted code')} will be voided.` : '',
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' ') : 'Close this sitting?'
}
