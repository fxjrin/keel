import type { VariantProps } from 'class-variance-authority'
import { LoaderCircleIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button, type buttonVariants } from '@/components/ui/button'
import { useConsole } from '@/testnet/console'

interface ActionButtonProps extends VariantProps<typeof buttonVariants> {
  /** Names the action, so only the pressed button shows progress. */
  at: string
  onClick: () => void
  disabled?: boolean
  children: ReactNode
  className?: string
}

/** A button for one ledger action: every other action waits while it runs. */
export function ActionButton(props: ActionButtonProps) {
  const { at, disabled = false, children, ...rest } = props
  const { busy } = useConsole()
  const running = busy === at
  return (
    <Button {...rest} disabled={disabled || busy !== null} aria-busy={running}>
      {running && (
        <LoaderCircleIcon className="animate-spin motion-reduce:hidden" aria-hidden="true" />
      )}
      {children}
    </Button>
  )
}

export function ProblemNote({ at }: { at: string }) {
  const { problem } = useConsole()
  if (problem?.at !== at) return null
  return (
    <p role="alert" className="text-base font-medium text-bad-11">
      {problem.text}
    </p>
  )
}
