import { statusLabel } from '@/app/app/admin/internal-exams/sittings/_components/sitting-labels'
import { sittingModeLabel } from '@/lib/utils/sitting-mode-label'

type HeaderSitting = {
  status: Parameters<typeof statusLabel>[0]
  mode: Parameters<typeof sittingModeLabel>[0]
  invigilatorName: string
}

export function sittingDescription(s: HeaderSitting): string {
  return `${statusLabel(s.status)} · ${sittingModeLabel(s.mode)} · Invigilator ${s.invigilatorName}`
}
