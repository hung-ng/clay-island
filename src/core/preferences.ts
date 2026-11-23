import type { TimeOfDayMode } from './dayClock'

export type VisualQuality = 'enhanced' | 'reduced'
export type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>

export type PreferencesSnapshot = {
  quality: VisualQuality
  lowFx: boolean
  forcedLowFx: boolean
  autoRotate: boolean
  reducedMotion: boolean
  timeOfDay: TimeOfDayMode
  dayCount: number
}

const QUALITY_KEY = 'clayisland.visualQuality'
const ROTATE_KEY = 'clayisland.autoRotate'
const MOTION_KEY = 'clayisland.reducedMotion'
const TIME_OF_DAY_KEY = 'clayisland.timeOfDay'
const DAY_COUNT_KEY = 'clayisland.dayCount'
const FIRST_CAST_KEY = 'clayisland.firstCast'

function read(storage: PreferenceStorage | null, key: string): string | null {
  try { return storage?.getItem(key) ?? null } catch { return null }
}

function storedBoolean(value: string | null, fallback: boolean): boolean {
  if (value === 'true') return true
  if (value === 'false') return false
  return fallback
}

export class Preferences {
  private qualityValue: VisualQuality
  private autoRotateValue: boolean
  private reducedMotionValue: boolean
  private timeOfDayValue: TimeOfDayMode
  private dayCountValue: number
  private firstCastValue: boolean
  private readonly forced: boolean

  constructor(
    private readonly storage: PreferenceStorage | null,
    search: string,
    systemReducedMotion = false,
  ) {
    this.forced = new URLSearchParams(search).get('lowfx') === '1'
    const quality = read(storage, QUALITY_KEY)
    this.qualityValue = quality === 'reduced' ? 'reduced' : 'enhanced'
    this.autoRotateValue = storedBoolean(read(storage, ROTATE_KEY), true)
    this.reducedMotionValue = storedBoolean(read(storage, MOTION_KEY), systemReducedMotion)
    const timeOfDay = read(storage, TIME_OF_DAY_KEY)
    this.timeOfDayValue = timeOfDay === 'day' || timeOfDay === 'night' ? timeOfDay : 'auto'
    const dayCount = Number.parseInt(read(storage, DAY_COUNT_KEY) ?? '', 10)
    this.dayCountValue = Number.isInteger(dayCount) && dayCount >= 1 ? dayCount : 1
    this.firstCastValue = read(storage, FIRST_CAST_KEY) === 'true'
  }

  get snapshot(): PreferencesSnapshot {
    const quality = this.forced ? 'reduced' : this.qualityValue
    return {
      quality,
      lowFx: quality === 'reduced',
      forcedLowFx: this.forced,
      autoRotate: this.autoRotateValue,
      reducedMotion: this.reducedMotionValue,
      timeOfDay: this.timeOfDayValue,
      dayCount: this.dayCountValue,
    }
  }

  setQuality(quality: VisualQuality): boolean {
    if (this.forced) return false
    try {
      this.storage?.setItem(QUALITY_KEY, quality)
      if (!this.storage) return false
      this.qualityValue = quality
      return true
    } catch { return false }
  }

  setAutoRotate(on: boolean): void {
    this.autoRotateValue = on
    try { this.storage?.setItem(ROTATE_KEY, String(on)) } catch { /* session-only */ }
  }

  setReducedMotion(on: boolean): void {
    this.reducedMotionValue = on
    try { this.storage?.setItem(MOTION_KEY, String(on)) } catch { /* session-only */ }
  }

  setTimeOfDay(mode: TimeOfDayMode): void {
    this.timeOfDayValue = mode
    try { this.storage?.setItem(TIME_OF_DAY_KEY, mode) } catch { /* session-only */ }
  }

  setDayCount(count: number): void {
    this.dayCountValue = count
    try { this.storage?.setItem(DAY_COUNT_KEY, String(count)) } catch { /* session-only */ }
  }

  get hasCast(): boolean { return this.firstCastValue }

  recordCast(): void {
    if (this.firstCastValue) return
    this.firstCastValue = true
    try { this.storage?.setItem(FIRST_CAST_KEY, 'true') } catch { /* session-only */ }
  }
}
