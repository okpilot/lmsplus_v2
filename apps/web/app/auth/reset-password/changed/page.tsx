import { AuthShell } from '@/components/auth/auth-shell'
import { ResetSuccess } from '../_components/reset-success'

export default function PasswordChangedPage() {
  return (
    <AuthShell subtitle="Password reset">
      <ResetSuccess />
    </AuthShell>
  )
}
