import { type DeskApiError, deskApi } from '@/api'
import { Button } from '@/components/ui/button'

const DOWN_TITLE: Readonly<Record<DeskApiError['kind'], string>> = {
  unreachable: 'Desk API is not answering',
  'no-sample': 'Desk API has no sample yet',
  'not-found': 'Desk API has no such route',
  http: 'Desk API returned an error',
  invalid: 'Desk API sent an unexpected response',
}

interface ApiDownProps {
  error: DeskApiError
  retrying?: boolean
  onRetry: () => void
  /** Replaces the title for a 404, which some routes use for "not made yet". */
  notFoundTitle?: string
}

export function ApiDown({ error, retrying = false, onRetry, notFoundTitle }: ApiDownProps) {
  const title = error.kind === 'not-found' && notFoundTitle ? notFoundTitle : DOWN_TITLE[error.kind]
  return (
    <div role="alert" className="flex flex-col items-center gap-1 tile px-6 py-16 text-center">
      <p className="text-xl font-semibold">{title}</p>
      <p className="text-sm break-all text-muted-foreground">{deskApi.baseUrl}</p>
      <Button
        className="mt-4 max-md:h-11"
        onClick={onRetry}
        disabled={retrying}
        aria-busy={retrying}
      >
        Retry
      </Button>
    </div>
  )
}
