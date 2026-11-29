const LEVELS = [1, 0.85, 0.72, 0.6] as const
const WINDOW_MS = 1000
const MIN_RESIZE_INTERVAL_MS = 1500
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
  private sinceResize = Infinity
  private lastStep: 'up' | 'down' | null = null
  private recoveryMs = RECOVERY_MS
  private readonly budget: number

  constructor(readonly refreshInterval: number) {
    this.budget = Math.max(refreshInterval, SLOWEST_BUDGET_MS)
  }

  get ratio(): number { return LEVELS[this.level]! }

  resetWindow(): void {
    this.healthyMs = 0
    this.clearSamples()
  }

  sample(interval: number): void {
    if (!Number.isFinite(interval) || interval <= 0) return
    // One stall can contribute at most three refreshes of evidence.
    const elapsed = Math.min(interval, this.budget * 3)
    this.sinceResize += elapsed
    this.elapsed += elapsed
    this.frames++
    if (interval > this.budget * 1.2) this.late++
    if (this.elapsed < WINDOW_MS) return

    const average = this.elapsed / this.frames / this.budget
    const lateFraction = this.late / this.frames
    const overloaded = average >= 1.15 && lateFraction >= 0.15
    const healthy = average <= 1.04 && lateFraction <= 0.1
    this.healthyMs = healthy ? this.healthyMs + this.elapsed : 0
    this.clearSamples()

    if (this.sinceResize < MIN_RESIZE_INTERVAL_MS) return
    if (overloaded && this.level < LEVELS.length - 1) {
      this.level++
      this.recoveryMs = this.lastStep === 'up' && this.sinceResize < RECOVERY_MS ? RETRY_MS : RECOVERY_MS
      this.lastStep = 'down'
    } else if (this.healthyMs >= this.recoveryMs && this.level > 0) {
      this.level--
      this.lastStep = 'up'
      // A longer wait applies to one retry. A further miss re-arms it.
      this.recoveryMs = RECOVERY_MS
    } else {
      return
    }
    this.sinceResize = 0
    this.healthyMs = 0
  }

  private clearSamples(): void {
    this.elapsed = 0
    this.frames = 0
    this.late = 0
  }
}
