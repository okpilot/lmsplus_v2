import { plural } from '@/app/app/admin/internal-exams/sittings/_utils/plural'

export function closeDialogText({ unstarted }: Readonly<{ unstarted: number }>): string {
  return unstarted > 0
    ? `${plural(unstarted, 'unstarted code')} will be voided.`
    : 'Close this sitting?'
}
