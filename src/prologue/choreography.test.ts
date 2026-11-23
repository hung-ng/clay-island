import { describe, expect, it } from 'vitest'
import { CAMERA_HOME, islandFraming } from '../camera/policy'
import { GOLDEN_T, sampleAt } from '../core/dayClock'
import { createInitialWorldBlueprint } from '../world/blueprint'
import {
  CAMPFIRE_BEATS,
  CAMPFIRE_IGNITE,
  crossedPrologueCues,
  HUT_BEATS,
  PROLOGUE_CUES,
  PROLOGUE_DURATION,
  TITLE_HOLD,
  TREE_CHOPS,
  prologueDayParams,
  prologueStateAt,
} from './choreography'

describe('prologue choreography', () => {
  const blueprint = createInitialWorldBlueprint(7)

  it('lays the fire before lighting it and settles on a complete village in twelve seconds', () => {
    expect(PROLOGUE_DURATION).toBe(12)
    expect(prologueStateAt(0, blueprint).treeGrowth).toBeGreaterThan(0)
    expect(prologueStateAt(0, blueprint).hutStages).toEqual([0, 0, 0])
    expect(prologueStateAt(CAMPFIRE_BEATS[0] - 0.1, blueprint).campfireProgress).toBe(0)
    expect(prologueStateAt(CAMPFIRE_IGNITE - 0.1, blueprint).campfireProgress).toBeCloseTo(0.99)
    expect(prologueStateAt(CAMPFIRE_IGNITE, blueprint).campfireProgress).toBe(1)
    const final = prologueStateAt(PROLOGUE_DURATION, blueprint)
    expect(final.hutStages).toEqual([1, 1, 1])
    expect(final.treeGrowth).toBe(1)
    expect(final.campfireProgress).toBe(1)
  })

  it('grows huts continuously rather than snapping between stages', () => {
    const samples = Array.from(
      { length: 60 },
      (_, index) => prologueStateAt(1 + index * 0.2, blueprint).hutStages[0],
    )

    for (let index = 1; index < samples.length; index++) {
      expect(samples[index]).toBeGreaterThanOrEqual(samples[index - 1]!)
    }

    for (let index = 1; index < samples.length; index++) {
      expect(samples[index]! - samples[index - 1]!).toBeLessThan(0.2)
    }

    const mid = prologueStateAt(7, blueprint).hutStages
    expect(mid[0]).not.toBeCloseTo(mid[2], 2)
  })

  it('keeps each villager moving through the first hauling stretch', () => {
    for (let actor = 0; actor < 6; actor++) {
      const positions = Array.from(
        { length: 11 },
        (_, index) => prologueStateAt(2.5 + index * 0.25, blueprint).actorStates[actor]!.position,
      )

      let longestStill = 0
      let run = 0
      for (let index = 1; index < positions.length; index++) {
        const previous = positions[index - 1]!
        const current = positions[index]!
        const moved = Math.hypot(current.x - previous.x, current.z - previous.z)
        run = moved < 0.01 ? run + 1 : 0
        longestStill = Math.max(longestStill, run)
      }

      expect(longestStill).toBeLessThan(4)
    }
  })

  it('keeps each construction beat visibly causal', () => {
    HUT_BEATS.forEach((beats, hut) => {
      beats.forEach((at, index) => {
        const state = prologueStateAt(at, blueprint)
        expect(state.hutStages[hut]).toBeGreaterThan(0)
        expect(state.actorStates[hut * 2 + index % 2]!.pose).toBe('hammer')
      })
    })

    CAMPFIRE_BEATS.forEach((at, index) => {
      const actor = prologueStateAt(at, blueprint).actorStates[4 + index % 2]!
      expect(actor.pose).toBe('place')
      expect(Math.hypot(actor.position.x, actor.position.z)).toBeLessThan(1.4)
    })
    const kindler = prologueStateAt(CAMPFIRE_IGNITE, blueprint).actorStates[5]!
    expect(kindler.pose).toBe('kneel')
    expect(Math.hypot(kindler.position.x, kindler.position.z)).toBeLessThan(1.4)

    for (const actor of [4, 5]) {
      const carries = Array.from(
        { length: 40 },
        (_, index) => prologueStateAt(3 + index * 0.2, blueprint).actorStates[actor]!.carry,
      )
      expect(carries).toContain('wood')
      expect(carries).toContain(null)
    }
  })

  it('holds the wide title and pushes in through construction to the fire', () => {
    const shot = (elapsed: number) => prologueStateAt(elapsed, blueprint).camera
    const distance = ({ position, target }: ReturnType<typeof shot>) => Math.hypot(
      position.x - target.x, position.y - target.y, position.z - target.z,
    )
    expect(shot(0)).toEqual(shot(TITLE_HOLD))
    expect(distance(shot(0))).toBeGreaterThan(distance(shot(3.5)))
    expect(distance(shot(3.5))).toBeGreaterThan(distance(shot(CAMPFIRE_IGNITE)))
    expect(shot(CAMPFIRE_IGNITE)).toEqual(shot(7.55))
    expect(distance(shot(CAMPFIRE_IGNITE))).toBeLessThan(distance(shot(PROLOGUE_DURATION)))
  })

  it('lands on the same viewport-dependent home pose as Reset Camera', () => {
    const phone = islandFraming(390, 844, 64, 140)
    const final = prologueStateAt(PROLOGUE_DURATION, blueprint, false, phone)
    expect(final.camera).toEqual(phone.home)
    expect(final.frame).toBe(blueprint.handoffFrame)
    expect(final.finished).toBe(true)
    const before = prologueStateAt(PROLOGUE_DURATION - 0.01, blueprint, false, phone)
    expect(before.camera.position.z).toBeCloseTo(final.camera.position.z, 2)
    expect(prologueStateAt(PROLOGUE_DURATION, blueprint).camera).toEqual(CAMERA_HOME)
  })

  it('uses stable home framing under reduced motion', () => {
    const phone = islandFraming(390, 844, 64, 140)
    for (const at of [0, CAMPFIRE_IGNITE, PROLOGUE_DURATION]) {
      expect(prologueStateAt(at, blueprint, true, phone).camera).toEqual(phone.home)
    }
  })

  it('holds one night around ignition, then finishes after sunrise', () => {
    expect(prologueDayParams(TITLE_HOLD).t).toBe(GOLDEN_T)
    expect(prologueDayParams(CAMPFIRE_IGNITE - 0.25).kind).toBe('night')
    expect(prologueDayParams(CAMPFIRE_IGNITE + 0.6).kind).toBe('night')
    expect(prologueDayParams(8.7).kind).toBe('dawn')
    expect(prologueDayParams(10).kind).toBe('day')
    expect(prologueDayParams(11.6).t).toBe(GOLDEN_T)
  })

  it('opens and closes on the canonical golden look with no visible cut', () => {
    const canonical = sampleAt(GOLDEN_T)
    for (const at of [0, PROLOGUE_DURATION]) {
      const edge = prologueDayParams(at)
      expect(edge.skyHigh).toBe(canonical.skyHigh)
      expect(edge.skyLow).toBe(canonical.skyLow)
      expect(edge.keyIntensity).toBeCloseTo(canonical.keyIntensity, 9)
      expect(edge.starOpacity).toBeCloseTo(canonical.starOpacity, 9)
      expect(edge.fireflyLevel).toBeCloseTo(canonical.fireflyLevel, 9)
    }

    const early = Array.from({ length: 61 }, (_, index) => prologueDayParams(TITLE_HOLD + index / 60))
    expect(early[0]!.starOpacity).toBe(0)
    for (let index = 1; index < early.length; index++) {
      expect(early[index]!.starOpacity - early[index - 1]!.starOpacity).toBeLessThan(0.12)
    }
  })

  it('grows the trees across the whole intro rather than the opening seconds', () => {
    // Trees once finished at 3.6s, so the forest was static for four fifths of
    // the run while everything else kept moving.
    expect(prologueStateAt(3.6, blueprint).treeGrowth).toBeLessThan(0.6)
    expect(prologueStateAt(PROLOGUE_DURATION / 2, blueprint).treeGrowth).toBeLessThan(0.95)
    expect(prologueStateAt(PROLOGUE_DURATION, blueprint).treeGrowth).toBe(1)

    const samples = Array.from(
      { length: 60 },
      (_, index) => prologueStateAt(index * PROLOGUE_DURATION / 59, blueprint).treeGrowth,
    )
    for (let index = 1; index < samples.length; index++) {
      expect(samples[index]!).toBeGreaterThanOrEqual(samples[index - 1]!)
    }
    // Still visibly growing well past the halfway mark.
    expect(samples.at(-1)! - samples[Math.floor(samples.length * 0.7)]!).toBeGreaterThan(0.02)
  })

  it('fells trees for timber and regrows them before the handoff', () => {
    const felled = prologueStateAt(TREE_CHOPS[0].at + 0.25, blueprint).treeGrowths[TREE_CHOPS[0].tree]!
    const standing = prologueStateAt(TREE_CHOPS[0].at - 0.5, blueprint).treeGrowths[TREE_CHOPS[0].tree]!
    expect(felled).toBeLessThan(standing)
    expect(felled).toBeLessThan(0.3)

    // Gameplay builds all twelve trees 'normal', so the prologue has to hand
    // back a full-grown forest however many were cut down along the way.
    const final = prologueStateAt(PROLOGUE_DURATION, blueprint).treeGrowths
    expect(final).toHaveLength(12)
    for (const growth of final) expect(growth).toBe(1)

    // Every chop must land while somebody is actually working, not after.
    for (const chop of TREE_CHOPS) {
      expect(chop.at).toBeGreaterThan(0)
      expect(chop.at).toBeLessThan(PROLOGUE_DURATION - 2)
    }
  })

  it('holds a single daylight sample under reduced motion', () => {
    const samples = [0, 4, CAMPFIRE_IGNITE, 10, PROLOGUE_DURATION].map(
      elapsed => prologueDayParams(elapsed, true),
    )
    for (const sample of samples) expect(sample.t).toBe(GOLDEN_T)
  })

  it('emits every crossed cue once, including across a frame hitch', () => {
    expect(crossedPrologueCues(5.15, 7.2).map(cue => cue.kind)).toEqual([
      'hammer', 'place', 'hammer', 'place', 'place', 'ignite',
    ])
    expect(crossedPrologueCues(0, PROLOGUE_DURATION)).toEqual(PROLOGUE_CUES)
    expect(crossedPrologueCues(5, 5)).toEqual([])
  })
})
