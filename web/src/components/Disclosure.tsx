import { ChevronDownIcon } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useWideScreen } from '@/lib/media'

/** Contract IDs, ledgers and links, folded away until someone asks for them. */
export function TechDetails({ children }: { children: ReactNode }) {
  return (
    <details className="group text-sm">
      <summary className="inline-flex h-11 cursor-pointer list-none items-center gap-1 rounded-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:h-8 [&::-webkit-details-marker]:hidden">
        Technical details
        <ChevronDownIcon className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 pb-2">{children}</div>
    </details>
  )
}

/**
 * Shows its content on tablet and desktop; on a phone, behind a button, so the page leads
 * with the summary and the chart loads only when asked for.
 */
export function PhoneReveal({ label, children }: { label: string; children: ReactNode }) {
  const wide = useWideScreen()
  const [open, setOpen] = useState(false)
  if (wide || open) return children
  return (
    <Button variant="outline" size="lg" className="w-full" onClick={() => setOpen(true)}>
      {label}
      <ChevronDownIcon />
    </Button>
  )
}
