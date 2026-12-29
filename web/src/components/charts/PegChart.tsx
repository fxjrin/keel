import { grass, grassDark, sand, sandDark } from '@radix-ui/colors'
import {
  ColorType,
  LineSeries,
  LineStyle,
  LineType,
  type SeriesMarker,
  type Time,
  createChart,
  createSeriesMarkers,
} from 'lightweight-charts'
import { useEffect, useRef } from 'react'
import {
  type GridOptions,
  type LinePoint,
  type Sampling,
  gridStep,
  makeGrid,
  sampleOnGrid,
  snapToGrid,
} from '@/lib/chart'
import { type Theme, useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'
import { BandPrimitive } from './bandPrimitive'
import type { LineTone } from './ChartLegend'

export interface ChartLine {
  id: string
  label: string
  tone: LineTone
  /** Distance from the real rate in bps. */
  points: readonly LinePoint[]
}

export interface ChartMarker {
  time: number
  lineId: string
}

interface PegChartProps {
  lines: readonly ChartLine[]
  /** Band half-width in bps: one value, or steps that each hold until the next. */
  band: number | readonly LinePoint[]
  markers?: readonly ChartMarker[]
  sampling: Sampling
  grid?: GridOptions
  className?: string
}

interface Palette {
  text: string
  lines: Readonly<Record<LineTone, string>>
  fill: string
  edge: string
  zero: string
  marker: string
}

// Canvas colors come from the sRGB Radix scales; CSS variables may resolve to display-p3,
// which the chart's own color parsing does not read.
const PALETTE: Readonly<Record<Theme, Palette>> = {
  light: {
    text: sand.sand11,
    lines: { primary: sand.sand12, secondary: sand.sand9, muted: sand.sand8 },
    fill: grass.grass3,
    edge: grass.grass7,
    zero: sand.sand10,
    marker: grass.grass9,
  },
  dark: {
    text: sandDark.sand11,
    lines: { primary: sandDark.sand12, secondary: sandDark.sand9, muted: sandDark.sand8 },
    fill: grassDark.grass3,
    edge: grassDark.grass7,
    zero: sandDark.sand10,
    marker: grassDark.grass9,
  },
}

const toPercent = (bps: number): number => bps / 100

/** Signed percent for axis ticks: fewer decimals as values grow. */
export function percentTick(value: number): string {
  const abs = Math.abs(value)
  const digits = abs >= 1 ? 1 : 2
  const text = abs.toFixed(digits)
  if (Number(text) === 0) return '0%'
  return `${value > 0 ? '+' : '-'}${text}%`
}

function bandSteps(band: PegChartProps['band'], grid: readonly number[]) {
  if (typeof band === 'number') return [{ time: grid[0] ?? 0, width: toPercent(band) }]
  return sampleOnGrid(band, grid, 'hold').map(({ time, value }) => ({
    time,
    width: toPercent(value),
  }))
}

/**
 * Lines of distance from the real rate, in percent, over a shaded band; the dashed zero line is
 * the real rate itself. Every line is sampled onto one even time grid.
 */
export function PegChart({ lines, band, markers = [], sampling, grid, className }: PegChartProps) {
  const container = useRef<HTMLDivElement>(null)
  const { theme } = useTheme()

  useEffect(() => {
    const element = container.current
    const times = lines.flatMap((line) => line.points.map((p) => p.time))
    if (!element || times.length === 0) return
    const colors = PALETTE[theme]
    const start = Math.min(...times)
    const end = Math.max(...times)
    const step = gridStep(end - start, grid)
    const timeGrid = makeGrid(Math.floor(start / step) * step, end, step)
    const chart = createChart(element, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: colors.text,
        fontFamily: getComputedStyle(element).fontFamily,
        fontSize: 12,
        attributionLogo: true,
      },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.12 } },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false,
        // Lets fitContent show the whole grid on a phone-width chart.
        minBarSpacing: 0.01,
      },
      crosshair: {
        vertLine: { color: colors.edge, labelBackgroundColor: colors.text },
        horzLine: { color: colors.edge, labelBackgroundColor: colors.text },
      },
      localization: { priceFormatter: percentTick },
      handleScale: false,
      handleScroll: false,
    })
    const series = lines.map((line, i) => {
      const s = chart.addSeries(LineSeries, {
        color: colors.lines[line.tone],
        lineWidth: 2,
        lineType: LineType.WithSteps,
        priceLineVisible: false,
        // The last-value label would sit on top of the axis ticks; the page states the value.
        lastValueVisible: false,
        crosshairMarkerVisible: i === 0,
      })
      s.setData(
        sampleOnGrid(line.points, timeGrid, sampling).map(({ time, value }) => ({
          time: time as Time,
          value: toPercent(value),
        })),
      )
      return { line, s }
    })
    const first = series[0]?.s
    if (first) {
      first.attachPrimitive(
        new BandPrimitive(bandSteps(band, timeGrid), { fill: colors.fill, edge: colors.edge }),
      )
      first.createPriceLine({
        price: 0,
        color: colors.zero,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
      })
    }
    series.forEach(({ line, s }) => {
      const snapped = markers
        .filter((m) => m.lineId === line.id)
        .map((m) => snapToGrid(m.time, timeGrid))
        .filter((t): t is number => t !== null)
      const unique = [...new Set(snapped)].sort((a, b) => a - b)
      if (unique.length === 0) return
      const marks: SeriesMarker<Time>[] = unique.map((time) => ({
        time: time as Time,
        position: 'inBar',
        shape: 'circle',
        color: colors.marker,
        size: 0.5,
      }))
      createSeriesMarkers(s, marks)
    })
    chart.timeScale().fitContent()
    return () => chart.remove()
  }, [lines, band, markers, sampling, grid, theme])

  return <div ref={container} className={cn('h-60 w-full', className)} />
}
