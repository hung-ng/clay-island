import { describe, expect, it } from 'vitest'
import { detectRefreshInterval, pixelRatioCeiling, ResolutionScale } from './resolution'

function advance(scale: ResolutionScale, interval: number, duration: number): void {
  for (let time = 0; time + interval <= duration; time += interval) scale.sample(interval)
}

describe('display cadence', () => {
  it.each([30, 60, 90, 120, 144, 165, 240, 360])('learns %i Hz with some missed callbacks', hz => {
    const period = 1000 / hz
    expect(detectRefreshInterval([
      period, period * 2, period, period, period * 3, period, period,
      period, period, period, period, 800,
    ])).toBeCloseTo(period)
  })

  it('waits for enough usable samples', () => {
    expect(detectRefreshInterval([0, NaN, 800, 16.7])).toBeNull()
  })
})

describe('adaptive resolution', () => {
  it.each([30, 60, 120, 144])('steps down only after sustained misses at %i Hz', hz => {
    const scale = new ResolutionScale(1000 / hz)
    const interval = Math.max(1000 / hz, 1000 / 60)
    advance(scale, interval * 2, 900)
    expect(scale.ratio).toBe(1)
    advance(scale, interval * 2, 200)
    expect(scale.ratio).toBe(0.85)
  })

  it.each([90, 120, 144, 240])('keeps full resolution at a steady 60 fps on a %i Hz display', hz => {
    const scale = new ResolutionScale(1000 / hz)
    advance(scale, 1000 / 60, 20000)
    expect(scale.ratio).toBe(1)
  })

  it('responds to sustained near misses without waiting for a whole refresh to be lost', () => {
    const scale = new ResolutionScale(1000 / 60)
    advance(scale, 21, 1100)
    expect(scale.ratio).toBe(0.85)
  })

  it('responds when a refresh is missed every few frames', () => {
    const period = 1000 / 60
    const scale = new ResolutionScale(period)
    for (let i = 0; i < 12; i++) {
      advance(scale, period, period * 4)
      scale.sample(period * 2)
    }
    expect(scale.ratio).toBe(0.85)
  })

  it('ignores an isolated hitch and alternating callback jitter', () => {
    const scale = new ResolutionScale(1000 / 60)
    scale.sample(1800)
    for (let i = 0; i < 180; i++) {
      scale.sample(24)
      scale.sample(9.33)
    }
    expect(scale.ratio).toBe(1)
  })

  it('bounds the steps and waits between buffer resizes', () => {
    const scale = new ResolutionScale(1000 / 60)
    advance(scale, 34, 1100)
    expect(scale.ratio).toBe(0.85)
    advance(scale, 34, 1100)
    expect(scale.ratio).toBe(0.85)
    advance(scale, 34, 3500)
    expect(scale.ratio).toBe(0.6)
    advance(scale, 16.666, 5000)
    expect(scale.ratio).toBe(0.6)
    advance(scale, 16.666, 2000)
    expect(scale.ratio).toBe(0.72)
    advance(scale, 16.666, 22000)
    expect(scale.ratio).toBe(1)
  })

  it('waits longer to retry an increase that brought missed frames back', () => {
    const scale = new ResolutionScale(1000 / 60)
    advance(scale, 34, 1100)
    advance(scale, 16.666, 7000)
    expect(scale.ratio).toBe(1)
    advance(scale, 34, 2100)
    expect(scale.ratio).toBe(0.85)
    advance(scale, 16.666, 8000)
    expect(scale.ratio).toBe(0.85)
    advance(scale, 16.666, 12000)
    expect(scale.ratio).toBe(1)
  })

  it('uses the longer wait for one retry only', () => {
    const scale = new ResolutionScale(1000 / 60)
    advance(scale, 34, 6000)
    expect(scale.ratio).toBe(0.6)
    advance(scale, 16.666, 7000)
    expect(scale.ratio).toBe(0.72)
    advance(scale, 34, 2100)
    expect(scale.ratio).toBe(0.6)
    advance(scale, 16.666, 12000)
    expect(scale.ratio).toBe(0.6)
    advance(scale, 16.666, 7000)
    expect(scale.ratio).toBe(0.72)
    advance(scale, 16.666, 7000)
    expect(scale.ratio).toBe(0.85)
  })

  it.each([
    { mode: 'Enhanced', lowFx: false, fullSize: 2048, lowerRatios: [0.72, 0.6] },
    { mode: 'Reduced', lowFx: true, fullSize: 1024, lowerRatios: [0.72, 0.6, 0.5] },
  ])('scales $mode resolution before shrinking its shadow map', ({ lowFx, fullSize, lowerRatios }) => {
    const scale = new ResolutionScale(1000 / 60, lowFx)
    advance(scale, 34, 1100)
    expect(scale.ratio).toBe(0.85)
    expect(scale.shadowMapSize).toBe(fullSize)
    for (const ratio of lowerRatios) {
      advance(scale, 34, 2100)
      expect(scale.ratio).toBe(ratio)
      expect(scale.shadowMapSize).toBe(fullSize)
    }
    const floor = lowerRatios.at(-1)
    advance(scale, 34, 2000)
    expect(scale.shadowMapSize).toBe(fullSize)
    advance(scale, 34, 1100)
    expect(scale.ratio).toBe(floor)
    expect(scale.shadowMapSize).toBe(fullSize / 2)

    advance(scale, 16.666, 5500)
    expect(scale.shadowMapSize).toBe(fullSize / 2)
    advance(scale, 16.666, 1500)
    expect(scale.shadowMapSize).toBe(fullSize)
    expect(scale.ratio).toBe(floor)
    for (const ratio of [...lowerRatios.slice(0, -1).reverse(), 0.85, 1]) {
      advance(scale, 16.666, 7000)
      expect(scale.ratio).toBe(ratio)
      expect(scale.shadowMapSize).toBe(fullSize)
    }
  })

  it.each([
    { device: 1, levels: [1, 0.85, 0.72, 0.625] },
    { device: 1.25, levels: [1.25, 1.0625, 0.9, 0.75, 0.625] },
    { device: 2, levels: [1.25, 1.0625, 0.9, 0.75, 0.625] },
    { device: 0.5, levels: [0.5] },
  ])('uses distinct Reduced steps at device DPR $device', ({ device, levels }) => {
    const ceiling = pixelRatioCeiling(device, true)
    const scale = new ResolutionScale(1000 / 60, true, ceiling)
    const dpr = () => scale.ratio * ceiling
    expect(dpr()).toBe(levels[0])
    levels.slice(1).forEach((level, index) => {
      advance(scale, 34, index === 0 ? 1100 : 2100)
      expect(dpr()).toBeCloseTo(level)
      expect(scale.shadowMapSize).toBe(1024)
    })
    advance(scale, 34, 2000)
    expect(scale.shadowMapSize).toBe(1024)
    advance(scale, 34, 1100)
    expect(scale.shadowMapSize).toBe(512)
    expect(dpr()).toBe(levels.at(-1))

    advance(scale, 16.666, 7000)
    expect(scale.shadowMapSize).toBe(1024)
    expect(dpr()).toBe(levels.at(-1))
    for (const level of levels.slice(0, -1).reverse()) {
      advance(scale, 16.666, 7000)
      expect(dpr()).toBeCloseTo(level)
    }
  })

  it('uses real time for the resize interval and shadow hold at 10 fps', () => {
    const scale = new ResolutionScale(1000 / 60, true, 1)
    advance(scale, 100, 1000)
    expect(scale.ratio).toBe(0.85)
    advance(scale, 100, 1000)
    expect(scale.ratio).toBe(0.85)
    advance(scale, 100, 1000)
    expect(scale.ratio).toBe(0.72)
    advance(scale, 100, 2000)
    expect(scale.ratio).toBe(0.625)
    advance(scale, 100, 2900)
    expect(scale.shadowMapSize).toBe(1024)
    scale.sample(100)
    expect(scale.shadowMapSize).toBe(512)
  })

  it.each([300, 600, 900, 1200])('still reaches the floor and small shadows at a steady %i ms per frame', ms => {
    const scale = new ResolutionScale(1000 / 60)
    advance(scale, ms, 120000)
    expect(scale.ratio).toBe(0.6)
    expect(scale.shadowMapSize).toBe(1024)
  })

  it.each([300, 950, 5000])('holds its level after one %i ms stall followed by late frames', stall => {
    // Vary where the stall lands inside the sample window.
    for (let phase = 0; phase < 60; phase++) {
      const scale = new ResolutionScale(1000 / 60)
      advance(scale, 1000 / 60, 2000 + phase * 17)
      scale.sample(stall)
      for (let i = 0; i < 4; i++) scale.sample(24)
      advance(scale, 1000 / 60, 2000)
      expect(scale.ratio).toBe(1)
    }
  })

  it('cannot use one long stall to spend the shadow hold or the recovery wait', () => {
    const scale = new ResolutionScale(1000 / 60, true, 0.5)
    scale.sample(7500)
    expect(scale.shadowMapSize).toBe(1024)
    advance(scale, 100, 2000)
    scale.sample(100)
    scale.sample(100)
    scale.sample(7500)
    expect(scale.shadowMapSize).toBe(1024)
    advance(scale, 100, 3000)
    expect(scale.shadowMapSize).toBe(512)

    advance(scale, 16.666, 5900)
    scale.sample(7500)
    expect(scale.shadowMapSize).toBe(512)
    advance(scale, 16.666, 7000)
    expect(scale.shadowMapSize).toBe(1024)
  })

  it('requires consecutive floor misses without a pause', () => {
    const scale = new ResolutionScale(1000 / 60)
    advance(scale, 34, 6000)
    advance(scale, 16.666, 2000)
    advance(scale, 34, 2200)
    expect(scale.shadowMapSize).toBe(2048)
    scale.resetWindow()
    advance(scale, 34, 2200)
    expect(scale.shadowMapSize).toBe(2048)
    advance(scale, 34, 1100)
    expect(scale.shadowMapSize).toBe(1024)
  })

  it('backs off when restoring the full shadow map brings back missed frames', () => {
    const scale = new ResolutionScale(1000 / 60)
    advance(scale, 34, 14000)
    advance(scale, 16.666, 7000)
    expect(scale.shadowMapSize).toBe(2048)
    advance(scale, 34, 4000)
    expect(scale.shadowMapSize).toBe(1024)
    advance(scale, 16.666, 9000)
    expect(scale.shadowMapSize).toBe(1024)
    advance(scale, 16.666, 10000)
    expect(scale.shadowMapSize).toBe(2048)
    expect(scale.ratio).toBe(0.6)
  })

  it('discards partial evidence on pause without changing the level', () => {
    const scale = new ResolutionScale(1000 / 60)
    advance(scale, 34, 800)
    scale.resetWindow()
    advance(scale, 34, 500)
    expect(scale.ratio).toBe(1)
    advance(scale, 34, 550)
    expect(scale.ratio).toBe(0.85)
    advance(scale, 16.666, 5300)
    scale.resetWindow()
    advance(scale, 16.666, 3000)
    expect(scale.ratio).toBe(0.85)
  })
})
