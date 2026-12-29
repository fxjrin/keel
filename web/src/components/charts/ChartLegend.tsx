export type LineTone = 'primary' | 'secondary' | 'muted'

export interface LegendItem {
  label: string
  tone: LineTone | 'band' | 'marker' | 'zero'
}

const SWATCH: Readonly<Record<LegendItem['tone'], string>> = {
  primary: 'h-0.5 w-4 bg-gray-12',
  secondary: 'h-0.5 w-4 bg-gray-9',
  muted: 'h-0.5 w-4 bg-gray-8',
  band: 'h-2.5 w-4 border-y border-good-7 bg-good-3',
  marker: 'size-2.5 rounded-full bg-good-9',
  zero: 'w-4 border-t border-dashed border-gray-10',
}

export function ChartLegend({ items }: { items: readonly LegendItem[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-2">
          <span aria-hidden="true" className={SWATCH[item.tone]} />
          {item.label}
        </li>
      ))}
    </ul>
  )
}
