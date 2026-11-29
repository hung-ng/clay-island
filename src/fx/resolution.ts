const LEVELS = [1, 0.85, 0.72, 0.6] as const
const REDUCED_LEVELS = [...LEVELS, 0.5] as const
const REDUCED_DPR_CAP = 1.25
const REDUCED_DPR_FLOOR = 0.625
export const FULL_SHADOW_MAP_SIZE = 2048
export const REDUCED_SHADOW_MAP_SIZE = 1024
const WINDOW_MS = 1000
// A frame fills at most a tenth of a window, so one stall cannot decide it.
// Windows follow real time down to 10 fps and still close below that.
const MAX_FRAME_EVIDENCE_MS = WINDOW_MS / 10
const MIN_STEP_INTERVAL_MS = 1500
const SHADOW_OVERLOAD_MS = 3000
const RECOVERY_MS = 6000
const RETRY_MS = 18000
// Steady 60 fps already feels smooth. On faster displays, don't trade
// visible resolution for frame rates above that.
const SLOWEST_BUDGET_MS = 1000 / 60

export function pixelRatioCeiling(deviceDpr: number, lowFx: boolean): number {
  return Math.min(deviceDpr, lowFx ? REDUCED_DPR_CAP : 1.5)
}

function reducedLevels(ceiling: number): readonly number[] {
  const floor = Math.min(1, REDUCED_DPR_FLOOR / ceiling)
  return [...REDUCED_LEVELS.filter(ratio => ratio > floor), floor]
}

export function detectRefreshInterval(samples: readonly number[]): number | null {
  const intervals = samples.filter(ms => ms >= 2 && ms <= 50).sort((a, b) => a - b)
  // The shorter intervals identify the refresh period even when a few
  // callbacks miss a refresh.
  return intervals.length < 8 ? null : intervals[Math.floor(intervals.length / 4)]!
}

export class ResolutionScale {
  private level = 0
  private elapsed = 0
  private windowMs = 0
  private wallMs = 0
  private frames = 0
  private late = 0
  private healthyMs = 0
  private shadowOverloadMs = 0
  private smallShadows = false
  private sinceStep = Infinity
  private lastStep: 'up' | 'down' | null = null
  private recoveryMs = RECOVERY_MS
  private readonly budget: number
  private levels: readonly number[]
  private readonly fullShadowMapSize: number

  constructor(
    readonly refreshInterval: number,
    private readonly lowFx = false,
    private ceiling = REDUCED_DPR_CAP,
  ) {
    this.budget = Math.max(refreshInterval, SLOWEST_BUDGET_MS)
    this.levels = lowFx ? reducedLevels(ceiling) : LEVELS
    this.fullShadowMapSize = lowFx ? REDUCED_SHADOW_MAP_SIZE : FULL_SHADOW_MAP_SIZE
  }

  get ratio(): number { return this.levels[this.level]! }
  get shadowMapSize(): number { return this.smallShadows ? this.fullShadowMapSize / 2 : this.fullShadowMapSize }

  setCeiling(ceiling: number): void {
    if (!this.lowFx || this.ceiling === ceiling) return
    this.ceiling = ceiling
    this.levels = reducedLevels(ceiling)
    const floor = this.levels.length - 1
    this.level = this.smallShadows ? floor : Math.min(this.level, floor)
    this.resetWindow()
  }

  resetWindow(): void {
    this.healthyMs = 0
    this.shadowOverloadMs = 0
    this.clearSamples()
  }

  sample(interval: number): void {
    if (!Number.isFinite(interval) || interval <= 0) return
    // Score frame quality with capped intervals. The shadow hold counts wall
    // time, with each frame limited to one window so a stall cannot spend it.
    const elapsed = Math.min(interval, this.budget * 3)
    this.sinceStep += interval
    this.windowMs += Math.min(interval, MAX_FRAME_EVIDENCE_MS)
    this.wallMs += Math.min(interval, WINDOW_MS)
    this.elapsed += elapsed
    this.frames++
    if (interval > this.budget * 1.2) this.late++
    if (this.windowMs < WINDOW_MS) return

    const average = this.elapsed / this.frames / this.budget
    const lateFraction = this.late / this.frames
    const overloaded = average >= 1.15 && lateFraction >= 0.15
    const healthy = average <= 1.04 && lateFraction <= 0.1
    const atFloor = this.level === this.levels.length - 1
    this.healthyMs = healthy ? this.healthyMs + this.elapsed : 0
    this.shadowOverloadMs = overloaded && atFloor && !this.smallShadows
      ? this.shadowOverloadMs + this.wallMs : 0
    this.clearSamples()

    if (this.sinceStep < MIN_STEP_INTERVAL_MS) return
    const shouldReduce = atFloor ? this.shadowOverloadMs >= SHADOW_OVERLOAD_MS : overloaded
    if (shouldReduce) {
      if (atFloor) this.smallShadows = true
      else this.level++
      this.recoveryMs = this.lastStep === 'up' && this.sinceStep < RECOVERY_MS ? RETRY_MS : RECOVERY_MS
      this.lastStep = 'down'
    } else if (this.healthyMs >= this.recoveryMs && (this.level > 0 || this.smallShadows)) {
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
    this.windowMs = 0
    this.wallMs = 0
    this.frames = 0
    this.late = 0
  }
}
