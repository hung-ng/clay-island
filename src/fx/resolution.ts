const LEVELS = [1, 0.85, 0.72, 0.6] as const
const REDUCED_LEVELS = [...LEVELS, 0.5] as const
export const FULL_SHADOW_MAP_SIZE = 2048
export const REDUCED_SHADOW_MAP_SIZE = 1024
const WINDOW_MS = 1000
const MIN_STEP_INTERVAL_MS = 1500
const SHADOW_OVERLOAD_MS = 3000
const RECOVERY_MS = 6000
const RETRY_MS = 18000
// Steady 60 fps already feels smooth. On faster displays, don't trade
// visible resolution for frame rates above that.
const SLOWEST_BUDGET_MS = 1000 / 60

export function detectRefreshInterval(samples: readonly number[]): number | null {
  const intervals = samples.filter(ms => ms >= 2 && ms <= 50).sort((a, b) => a - b)
  // The shorter intervals identify the refresh period even when a few
  // callbacks miss a refresh.
  return intervals.length < 8 ? null : intervals[Math.floor(intervals.length / 4)]!
}

export class ResolutionScale {
  private level = 0
  private elapsed = 0
  private frames = 0
  private late = 0
  private healthyMs = 0
  private shadowOverloadMs = 0
  private smallShadows = false
  private sinceStep = Infinity
  private lastStep: 'up' | 'down' | null = null
  private recoveryMs = RECOVERY_MS
  private readonly budget: number
  private readonly levels: readonly number[]
  private readonly fullShadowMapSize: number

  constructor(
    readonly refreshInterval: number,
    lowFx = false,
  ) {
    this.budget = Math.max(refreshInterval, SLOWEST_BUDGET_MS)
    this.levels = lowFx ? REDUCED_LEVELS : LEVELS
    this.fullShadowMapSize = lowFx ? REDUCED_SHADOW_MAP_SIZE : FULL_SHADOW_MAP_SIZE
  }

  get ratio(): number { return this.levels[this.level]! }
  get shadowMapSize(): number { return this.smallShadows ? this.fullShadowMapSize / 2 : this.fullShadowMapSize }

  resetWindow(): void {
    this.healthyMs = 0
    this.shadowOverloadMs = 0
    this.clearSamples()
  }

  sample(interval: number): void {
    if (!Number.isFinite(interval) || interval <= 0) return
    // One stall can contribute at most three refreshes of evidence.
    const elapsed = Math.min(interval, this.budget * 3)
    this.sinceStep += elapsed
    this.elapsed += elapsed
    this.frames++
    if (interval > this.budget * 1.2) this.late++
    if (this.elapsed < WINDOW_MS) return

    const average = this.elapsed / this.frames / this.budget
    const lateFraction = this.late / this.frames
    const overloaded = average >= 1.15 && lateFraction >= 0.15
    const healthy = average <= 1.04 && lateFraction <= 0.1
    const atFloor = this.level === this.levels.length - 1
    this.healthyMs = healthy ? this.healthyMs + this.elapsed : 0
    this.shadowOverloadMs = overloaded && atFloor && !this.smallShadows
      ? this.shadowOverloadMs + this.elapsed : 0
    this.clearSamples()

    if (this.sinceStep < MIN_STEP_INTERVAL_MS) return
    const shouldReduce = atFloor ? this.shadowOverloadMs >= SHADOW_OVERLOAD_MS : overloaded
    if (shouldReduce) {
      if (atFloor) this.smallShadows = true
      else this.level++
      this.recoveryMs = this.lastStep === 'up' && this.sinceStep < RECOVERY_MS ? RETRY_MS : RECOVERY_MS
      this.lastStep = 'down'
    } else if (this.healthyMs >= this.recoveryMs && this.level > 0) {
      if (this.smallShadows) this.smallShadows = false
      else this.level--
      this.lastStep = 'up'
      // A longer wait applies to one retry. A further miss re-arms it.
      this.recoveryMs = RECOVERY_MS
    } else {
      return
    }
    this.sinceStep = 0
    this.resetWindow()
  }

  private clearSamples(): void {
    this.elapsed = 0
    this.frames = 0
    this.late = 0
  }
}
