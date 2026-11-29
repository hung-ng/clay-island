import { describe, expect, it } from 'vitest'
import { detectRefreshInterval, ResolutionScale } from './resolution'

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

  it('drops to a smaller shadow map only after sustained misses at the floor', () => {
    const scale = new ResolutionScale(1000 / 60)
    advance(scale, 34, 6000)
    expect(scale.ratio).toBe(0.6)
    expect(scale.shadowMapSize).toBe(2048)
    advance(scale, 34, 10000)
    expect(scale.ratio).toBe(0.6)
    expect(scale.shadowMapSize).toBe(1024)

    advance(scale, 16.666, 5500)
    expect(scale.shadowMapSize).toBe(1024)
    advance(scale, 16.666, 1500)
    expect(scale.shadowMapSize).toBe(2048)
    expect(scale.ratio).toBe(0.6)
    advance(scale, 16.666, 7000)
    expect(scale.ratio).toBe(0.72)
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
