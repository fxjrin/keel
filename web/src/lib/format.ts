const SIGNIFICANT_DIGITS = 4
const PRICE_FRACTION_DIGITS = 4
const WHOLE_DOLLARS_FROM = 10_000

const grouped = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const cents = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
})

const toBigInt = (raw: bigint | string): bigint => (typeof raw === 'string' ? BigInt(raw) : raw)

/** Prints a non-negative fixed-point integer with `fractionDigits`, rounding half up. */
function formatScaled(value: bigint, decimals: number, fractionDigits: number): string {
  const drop = decimals - fractionDigits
  const rounded =
    drop > 0
      ? (value + 5n * 10n ** BigInt(drop - 1)) / 10n ** BigInt(drop)
      : value * 10n ** BigInt(-drop)
  const unit = 10n ** BigInt(fractionDigits)
  const whole = grouped.format(rounded / unit)
  if (fractionDigits === 0) return whole
  return `${whole}.${(rounded % unit).toString().padStart(fractionDigits, '0')}`
}

/**
 * Prints a fixed-point price: four decimals at or above 1, four significant digits below it.
 * Reflector prices carry 14 decimals and Stellar token amounts 7.
 */
export function formatPrice(raw: bigint | string, decimals: number): string {
  const value = toBigInt(raw)
  if (value === 0n) return '0'
  if (value >= 10n ** BigInt(decimals)) return formatScaled(value, decimals, PRICE_FRACTION_DIGITS)
  const digits = value.toString().length
  return formatScaled(value, decimals, Math.min(decimals, decimals - digits + SIGNIFICANT_DIGITS))
}

export function formatAmount(raw: bigint | string, decimals: number, fractionDigits = 2): string {
  return formatScaled(toBigInt(raw), decimals, fractionDigits)
}

/** Signed whole basis points; values that round to zero print as "0". */
export function formatBps(value: number): string {
  const rounded = Math.sign(value) * Math.round(Math.abs(value))
  if (rounded === 0) return '0'
  return `${rounded > 0 ? '+' : '-'}${grouped.format(Math.abs(rounded))}`
}

export function formatUsd(value: number): string {
  if (value > 0 && value < 0.01) return '<$0.01'
  return value >= WHOLE_DOLLARS_FROM ? dollars.format(value) : cents.format(value)
}

/** Dollars for a sentence: whole dollars from $10 up, cents below. */
export function formatUsdAbout(value: number): string {
  if (value > 0 && value < 0.01) return '<$0.01'
  return value >= 10 ? dollars.format(value) : cents.format(value)
}

/** Dollars that keep sub-cent amounts readable: two significant digits below one cent. */
export function formatUsdFine(value: number): string {
  if (value <= 0 || value >= 0.01) return formatUsd(value)
  return `$${value.toPrecision(2)}`
}

/** Absolute percent with one decimal, from basis points: -1084.22 becomes "10.8%". */
export function formatPercent(bps: number): string {
  return `${(Math.round(Math.abs(bps) / 10) / 10).toFixed(1)}%`
}

/** Absolute percent rounded up to one decimal, for "within" claims that must stay true. */
export function formatPercentCeil(bps: number): string {
  return `${(Math.ceil(Math.round(Math.abs(bps) * 100) / 1000) / 10).toFixed(1)}%`
}

/** A whole-bps setting as a percent without trailing zeros: 50 is "0.5%", 100 is "1%". */
export function formatBandPercent(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`
}

export function formatHours(hours: number): string {
  if (hours < 1) {
    const minutes = Math.round(hours * 60)
    return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
  }
  if (hours < 10) return `${hours.toFixed(1)} hours`
  return `${grouped.format(Math.round(hours))} hours`
}

/** Fixed-point amount with only the digits it needs: 5000000000 at 7 decimals is "500". */
export function formatUnits(raw: bigint | string, decimals: number): string {
  const text = formatScaled(toBigInt(raw), decimals, decimals)
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text
}

export function formatInteger(value: number): string {
  return grouped.format(value)
}

export function formatAge(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min`
  if (s < 86400) return `${Math.floor(s / 3600)} h`
  return `${Math.floor(s / 86400)} d`
}

export function middleTruncate(value: string, head = 6, tail = 5): string {
  return value.length <= head + tail + 3 ? value : `${value.slice(0, head)}...${value.slice(-tail)}`
}
