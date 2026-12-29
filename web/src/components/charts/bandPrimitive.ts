import type {
  AutoscaleInfo,
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts'

type DrawTarget = Parameters<IPrimitivePaneRenderer['draw']>[0]

/** A band width that applies from `time` until the next step. */
export interface BandStep {
  time: number
  width: number
}

interface BandColors {
  fill: string
  edge: string
}

/** Shades the range between -width and +width, step by step, and draws its two edges. */
export class BandPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null
  private series: ISeriesApi<SeriesType> | null = null
  private readonly steps: readonly BandStep[]
  private readonly colors: BandColors
  private readonly views: readonly IPrimitivePaneView[]

  constructor(steps: readonly BandStep[], colors: BandColors) {
    // Merging equal neighbours keeps a week of grid steps to a few rectangles.
    this.steps = steps.filter((step, i) => i === 0 || steps[i - 1]?.width !== step.width)
    this.colors = colors
    const renderer: IPrimitivePaneRenderer = { draw: (target) => this.draw(target) }
    this.views = [{ zOrder: () => 'bottom', renderer: () => renderer }]
  }

  attached({ chart, series }: SeriesAttachedParameter<Time>): void {
    this.chart = chart
    this.series = series
  }

  detached(): void {
    this.chart = null
    this.series = null
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views
  }

  autoscaleInfo(): AutoscaleInfo {
    const widest = Math.max(0, ...this.steps.map((s) => s.width))
    return { priceRange: { minValue: -widest, maxValue: widest } }
  }

  private draw(target: DrawTarget): void {
    const { chart, series } = this
    if (!chart || !series) return
    const timeScale = chart.timeScale()
    target.useBitmapCoordinateSpace(
      ({ context, bitmapSize, horizontalPixelRatio, verticalPixelRatio }) => {
        this.steps.forEach((step, i) => {
          const from = timeScale.timeToCoordinate(step.time as Time)
          const nextTime = this.steps[i + 1]?.time
          const to = nextTime === undefined ? null : timeScale.timeToCoordinate(nextTime as Time)
          const top = series.priceToCoordinate(step.width)
          const bottom = series.priceToCoordinate(-step.width)
          if (top === null || bottom === null) return
          const left = i === 0 || from === null ? 0 : Math.round(from * horizontalPixelRatio)
          const right = to === null ? bitmapSize.width : Math.round(to * horizontalPixelRatio)
          const y0 = Math.round(top * verticalPixelRatio)
          const y1 = Math.round(bottom * verticalPixelRatio)
          context.fillStyle = this.colors.fill
          context.fillRect(left, y0, right - left, y1 - y0)
          context.fillStyle = this.colors.edge
          const edge = Math.max(1, Math.round(verticalPixelRatio))
          context.fillRect(left, y0, right - left, edge)
          context.fillRect(left, y1 - edge, right - left, edge)
        })
      },
    )
  }
}
