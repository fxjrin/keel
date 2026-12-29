import { CheckIcon, CopyIcon } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { middleTruncate } from '@/lib/format'
import { LINK_CLASS, cn } from '@/lib/utils'

export type Network = 'public' | 'testnet'

const EXPLORER: Readonly<Record<Network, string>> = {
  public: 'https://soroscan.io',
  testnet: 'https://testnet.soroscan.io',
}
const COPIED_MS = 1500

interface ExternalLinkProps {
  href: string
  children: ReactNode
  className?: string
}

export function ExternalLink({ href, children, className }: ExternalLinkProps) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cn(LINK_CLASS, className)}>
      {children}
    </a>
  )
}

export function LedgerLink({ ledger, children }: { ledger: number; children: ReactNode }) {
  return <ExternalLink href={`${EXPLORER.public}/ledger/${ledger}`}>{children}</ExternalLink>
}

export function TxLink({ hash, network }: { hash: string; network: Network }) {
  return (
    <ExternalLink href={`${EXPLORER[network]}/tx/${hash}`} className="font-mono text-sm">
      <span title={hash}>{middleTruncate(hash)}</span>
    </ExternalLink>
  )
}

export function AccountLink({ id, network }: { id: string; network: Network }) {
  return (
    <ExternalLink href={`${EXPLORER[network]}/account/${id}`} className="font-mono text-sm">
      <span title={id}>{middleTruncate(id)}</span>
    </ExternalLink>
  )
}

export function ContractLink({ id, network = 'public' }: { id: string; network?: Network }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), COPIED_MS)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = (): void => {
    navigator.clipboard.writeText(id).then(
      () => setCopied(true),
      () => setCopied(false),
    )
  }

  return (
    <span className="inline-flex items-center gap-1">
      <ExternalLink href={`${EXPLORER[network]}/contract/${id}`} className="font-mono text-sm">
        <span title={id}>{middleTruncate(id)}</span>
      </ExternalLink>
      <Button
        variant="ghost"
        size="icon"
        onClick={copy}
        aria-label={copied ? 'Copied' : 'Copy contract ID'}
        className="size-8 text-muted-foreground max-md:size-11"
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
      </Button>
    </span>
  )
}
