import { formatAmount, formatPrice, formatUnits } from '@/lib/format'
import { TOKEN_DECIMALS } from '@/testnet/lane'

/** Two decimals from one unit up, four significant digits below, so micro trades stay legible. */
export function tokenText(raw: bigint, code: string): string {
  const abs = raw < 0n ? -raw : raw
  const one = 10n ** BigInt(TOKEN_DECIMALS)
  const digits = abs >= one ? formatAmount(abs, TOKEN_DECIMALS) : formatPrice(abs, TOKEN_DECIMALS)
  return `${raw < 0n ? '-' : ''}${digits} ${code}`
}

/** An amount as a person types it: no grouping and no more than four decimals. */
export const plainAmount = (raw: bigint): string =>
  formatUnits(raw - (raw % 1_000n), TOKEN_DECIMALS).replaceAll(',', '')

/** Reads a typed amount into token units, or null when it is not a number. */
export function parseAmount(text: string): bigint | null {
  const match = /^(\d{1,9})(?:\.(\d{0,7}))?$/.exec(text.trim())
  if (!match) return null
  const [, whole = '0', fraction = ''] = match
  return (
    BigInt(whole) * 10n ** BigInt(TOKEN_DECIMALS) + BigInt(fraction.padEnd(TOKEN_DECIMALS, '0'))
  )
}
