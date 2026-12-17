import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/**
 * Change Answer. While it is off, `reason` says why in a tooltip on a wrapping span (a disabled
 * button takes no hover); on touch the cue under the options carries the same text.
 */
export function ChangeAnswerButton({
  disabled,
  reason,
  onClick,
}: Readonly<{ disabled: boolean; reason?: string; onClick?: () => void }>) {
  const button = (
    <Button key="change" type="button" variant="outline" disabled={disabled} onClick={onClick}>
      Change Answer
    </Button>
  )
  if (!disabled || !reason) return button
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>{button}</TooltipTrigger>
      <TooltipContent>{reason}</TooltipContent>
    </Tooltip>
  )
}
