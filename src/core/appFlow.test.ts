import { describe, expect, it } from 'vitest'
import { canArmPower, initialAppFlow, simulatesGameplay, transitionAppFlow } from './appFlow'

describe('app flow', () => {
  it('starts in the intro and enters gameplay after the handoff', () => {
    const intro = initialAppFlow()
    expect(intro).toEqual({ phase: 'prologue', mode: 'intro', generation: 0 })
    const gameplay = transitionAppFlow(intro, { type: 'finishPrologue' })
    expect(gameplay).toEqual({ phase: 'gameplay', generation: 1 })
  })

  it('covers both sides of replay and returns to gameplay', () => {
    const gameplay = transitionAppFlow(initialAppFlow(), { type: 'finishPrologue' })
    const coverIn = transitionAppFlow(gameplay, { type: 'requestReplay' })
    expect(coverIn).toMatchObject({ phase: 'replay-transition', destination: 'prologue' })
    const replay = transitionAppFlow(coverIn, { type: 'coverReady' })
    expect(replay).toMatchObject({ phase: 'prologue', mode: 'replay' })
    const coverOut = transitionAppFlow(replay, { type: 'finishPrologue' })
    expect(coverOut).toMatchObject({ phase: 'replay-transition', destination: 'gameplay' })
    expect(transitionAppFlow(coverOut, { type: 'coverReady' }).phase).toBe('gameplay')
  })

  it('ignores illegal events without advancing generation', () => {
    const intro = initialAppFlow()
    expect(transitionAppFlow(intro, { type: 'requestReplay' })).toBe(intro)
    expect(transitionAppFlow(intro, { type: 'coverReady' })).toBe(intro)
  })

  it('simulates and accepts commands only during gameplay', () => {
    const intro = initialAppFlow()
    const gameplay = transitionAppFlow(intro, { type: 'finishPrologue' })

    expect(simulatesGameplay(intro)).toBe(false)
    expect(simulatesGameplay(gameplay)).toBe(true)
    expect(canArmPower(intro, false)).toBe(false)
    expect(canArmPower(gameplay, true)).toBe(false)
    expect(canArmPower(gameplay, false)).toBe(true)
  })
})
