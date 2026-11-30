import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { EventBus } from '../core/events'
import { RNG } from '../core/rng'
import type { CastCtx } from './power'
import { gustDirection, WIND, Wind } from './wind'

vi.mock('../fx/clayMaterial', async () => {
  const actual = await import('three')
  return { clayMaterial: vi.fn(() => new actual.MeshToonMaterial()) }
})

vi.mock('../fx/wobble', () => ({
  wobble: <T>(geometry: T): T => geometry,
}))

describe('gustDirection', () => {
  it('points outward from the island centre through the cast point', () => {
    expect(gustDirection(3, 4)).toEqual({ x: 0.6, z: 0.8 })
    expect(gustDirection(-5, 0)).toEqual({ x: -1, z: 0 })
  })

  it('falls back to a fixed direction at the exact centre', () => {
    expect(gustDirection(0, 0)).toEqual({ x: 1, z: 0 })
  })

  it('keeps the spec timing: 6 m radius, 0.8 s + 2.5 s beats, 3 s cooldown', () => {
    expect(WIND.radius).toBe(6)
    expect(WIND.anticipationSeconds).toBeCloseTo(0.8)
    expect(WIND.fruitDropDelaySeconds).toBeCloseTo(0.25)
    expect(WIND.gustSeconds).toBeCloseTo(2.5)
    expect(WIND.cooldown).toBe(3)
    expect(WIND.emberRadius).toBe(4.5)
    expect(WIND.emberChance).toBe(1)
    expect(WIND.emberHalfAngle * 180 / Math.PI).toBeCloseTo(50)
  })
})

type StubTree = {
  kind?: 'tree'
  x: number
  z: number
  burning?: boolean
  flare?: ReturnType<typeof vi.fn>
  sway: ReturnType<typeof vi.fn>
}
type StubHut = {
  kind: 'hut'
  x: number
  z: number
  burning: boolean
  flare: ReturnType<typeof vi.fn>
}
type StubVillager = { x: number; z: number; tumble: ReturnType<typeof vi.fn> }

function castContext(target: string, options: {
  campfire?: { x: number; z: number; lit?: boolean }
  reduced?: boolean
  trees?: StubTree[]
  huts?: StubHut[]
  villagers?: StubVillager[]
  x?: number
  z?: number
} = {}): {
  ctx: CastCtx
  world: {
    campfire: { x: number; z: number; lit: boolean; flare: ReturnType<typeof vi.fn> }
    dropFruitNear: ReturnType<typeof vi.fn>
    dropFruitFrom: ReturnType<typeof vi.fn>
    emberIgnite: ReturnType<typeof vi.fn>
    emberTarget: ReturnType<typeof vi.fn>
    igniteEmber: ReturnType<typeof vi.fn>
    villagerAt: ReturnType<typeof vi.fn>
  }
  burst: ReturnType<typeof vi.fn>
  groundSway: ReturnType<typeof vi.fn>
} {
  const burst = vi.fn()
  const groundSway = vi.fn()
  const x = options.x ?? 4
  const z = options.z ?? 0
  const campfirePosition = options.campfire
    ?? (target === 'campfire' ? { x, z, lit: true } : { x: 99, z: 99, lit: true })
  const villagers = options.villagers ?? []
  const world = {
    trees: options.trees ?? [],
    flowerPatches: [],
    huts: options.huts ?? [],
    villagers,
    campfire: {
      ...campfirePosition,
      id: 'campfire',
      kind: 'campfire',
      lit: campfirePosition.lit ?? true,
      flare: vi.fn(),
    },
    resolveTarget: vi.fn(() => target),
    dropFruitNear: vi.fn(),
    dropFruitFrom: vi.fn(),
    emberIgnite: vi.fn(() => false),
    emberTarget: vi.fn(() => null),
    igniteEmber: vi.fn(),
    treeAt: (x: number, z: number) => (
      options.trees?.find(tree => Math.hypot(tree.x - x, tree.z - z) <= 1.2) ?? null
    ),
    villagerAt: vi.fn((targetX: number, targetZ: number, radius = 1.2) => (
      villagers.find(villager => Math.hypot(villager.x - targetX, villager.z - targetZ) <= radius)
      ?? null
    )),
  }
  const ctx = {
    x,
    z,
    kind: target,
    power: 'wind',
    world,
    island: { sampleHeight: () => 0, group: new THREE.Group(), swayGroundCover: () => groundSway },
    scene: new THREE.Scene(),
    fx: { particles: { burst } },
    bus: new EventBus(),
    rng: new RNG(11),
    lowFx: false,
    reducedMotion: () => options.reduced ?? false,
  } as unknown as CastCtx
  return { ctx, world: world as never, burst, groundSway }
}

describe('Wind', () => {
  it.each([false, true])('reports Windfall after a successful fruit drop with reduced motion %s', (reduced) => {
    const tree = { x: 4, z: 0, sway: vi.fn() }
    const { ctx, world } = castContext('tree', { trees: [tree], reduced })
    const record = vi.fn()
    ctx.bus.on(record)

    new Wind().cast(ctx).update(4)
    expect(record).not.toHaveBeenCalledWith({ type: 'fruit:windfall' })

    world.dropFruitNear.mockReturnValue(1)
    world.dropFruitFrom.mockReturnValue(true)
    new Wind().cast(ctx).update(4)
    expect(record).toHaveBeenCalledWith({ type: 'fruit:windfall' })
  })

  it('keeps the anticipation and impact beats when aimed at a tree', () => {
    const tree = { x: 4, z: 0, sway: vi.fn() }
    const { ctx, world } = castContext('tree', { trees: [tree] })
    const events: string[] = []
    ctx.bus.on(event => events.push(event.type))

    const timeline = new Wind().cast(ctx)
    timeline.update(0)
    expect(events).toEqual(['power:anticipate'])

    timeline.update(1.59)
    expect(events).toEqual(['power:anticipate'])
    timeline.update(0.02)
    expect(events).toEqual(['power:anticipate', 'power:impact'])
    timeline.update(0.23)
    expect(world.dropFruitFrom).not.toHaveBeenCalled()
    timeline.update(0.02)
    expect(world.dropFruitFrom).toHaveBeenCalledExactlyOnceWith(tree, ctx.rng, false)
  })

  it('drops fruit from trees inside a gust aimed at nearby ground', () => {
    const tree = { x: 4, z: 0, sway: vi.fn() }
    const { ctx, world } = castContext('ground', { trees: [tree] })

    new Wind().cast(ctx).update(1.86)

    expect(world.dropFruitFrom).toHaveBeenCalledExactlyOnceWith(tree, ctx.rng, false)
  })

  it('drops fruit after the gust arrives at each tree, from upwind to downwind', () => {
    const upwind = { x: 1, z: 0, sway: vi.fn() }
    const centre = { x: 4, z: 0, sway: vi.fn() }
    const downwind = { x: 7, z: 0, sway: vi.fn() }
    const outside = { x: 11, z: 0, sway: vi.fn() }
    const { ctx, world } = castContext('tree', { trees: [downwind, centre, upwind, outside] })
    const timeline = new Wind().cast(ctx)

    timeline.update(0.8)
    timeline.update(0.25)
    expect(world.dropFruitNear).not.toHaveBeenCalled()
    expect(world.dropFruitFrom).not.toHaveBeenCalled()
    timeline.update(0.39)
    expect(world.dropFruitFrom).not.toHaveBeenCalled()
    timeline.update(0.02)
    expect(world.dropFruitFrom).toHaveBeenCalledExactlyOnceWith(upwind, ctx.rng, false)
    timeline.update(0.4)
    expect(world.dropFruitFrom).toHaveBeenNthCalledWith(2, centre, ctx.rng, false)
    timeline.update(0.4)
    expect(world.dropFruitFrom).toHaveBeenNthCalledWith(3, downwind, ctx.rng, false)
    expect(world.dropFruitFrom).toHaveBeenCalledTimes(3)
  })

  it('keeps leaves and ground cover at the same gust phase during a replay pause', () => {
    const { ctx, groundSway } = castContext('ground')
    const wind = new Wind()
    const now = vi.spyOn(performance, 'now').mockReturnValue(0)
    try {
      const timeline = wind.cast(ctx)
      timeline.update(0.8)
      now.mockReturnValue(400)
      timeline.update(0.4)
      wind.updateVisuals()
      const mesh = ctx.island.group.getObjectByName('wind-leaves') as THREE.InstancedMesh
      const before = new THREE.Matrix4()
      mesh.getMatrixAt(0, before)
      const phase = groundSway.mock.lastCall?.[0]
      const pose = new THREE.Matrix4()

      now.mockReturnValue(15_000)
      wind.updateVisuals()
      mesh.getMatrixAt(0, pose)
      expect(pose.equals(before)).toBe(true)
      expect(groundSway.mock.lastCall?.[0]).toBe(phase)

      timeline.update(0.2)
      wind.updateVisuals()
      mesh.getMatrixAt(0, pose)
      expect(pose.equals(before)).toBe(false)
      expect(groundSway.mock.lastCall?.[0]).toBeCloseTo(0.6)
    } finally {
      now.mockRestore()
    }
  })

  it('bends upwind trees first and skips trees outside the gust', () => {
    const upwind: StubTree = { x: 0, z: 1, sway: vi.fn() }
    const downwind: StubTree = { x: 8, z: 1, sway: vi.fn() }
    const outside: StubTree = { x: 4, z: 9, sway: vi.fn() }
    const { ctx } = castContext('ground', { trees: [upwind, downwind, outside] })

    new Wind().cast(ctx).update(0.8)

    expect(upwind.sway.mock.calls[0]?.slice(0, 2)).toEqual([1, 0])
    expect(upwind.sway.mock.calls[0]?.[2]).toBeCloseTo(0.9)
    expect(upwind.sway.mock.calls[0]?.[3]).toBeCloseTo(0.267)
    expect(downwind.sway.mock.calls[0]?.[3]).toBeCloseTo(1.333)
    expect(outside.sway).not.toHaveBeenCalled()
  })

  it('shows stationary leaves without swaying trees under reduced motion', () => {
    const tree: StubTree = { x: 5, z: 1, sway: vi.fn() }
    const { ctx, world } = castContext('tree', { reduced: true, trees: [tree] })

    const timeline = new Wind().cast(ctx)
    timeline.update(1.05)

    const leaves = ctx.island.group.getObjectByName('wind-leaves')
    expect(leaves?.visible).toBe(true)
    expect(tree.sway).not.toHaveBeenCalled()
    expect(world.dropFruitNear).toHaveBeenCalled()
    timeline.update(1)
    expect(ctx.island.group.getObjectByName('wind-leaves')).toBeUndefined()
  })

  it('flares the campfire and emits its journal event when the gust reaches it', () => {
    const campfire = castContext('campfire')
    const events: string[] = []
    campfire.ctx.bus.on(event => events.push(event.type))
    const timeline = new Wind().cast(campfire.ctx)

    timeline.update(1.59)
    expect(campfire.world.campfire.flare).not.toHaveBeenCalled()
    expect(events).toEqual(['power:anticipate'])
    timeline.update(0.02)
    expect(campfire.world.campfire.flare).toHaveBeenCalledExactlyOnceWith(2, 3)
    expect(events).toEqual(['power:anticipate', 'campfire:flared', 'power:impact'])

    const nearbyGround = castContext('ground', {
      x: 5.9,
      campfire: { x: 0, z: 0 },
    })
    const gust = new Wind().cast(nearbyGround.ctx)
    gust.update(0.8)
    expect(nearbyGround.world.campfire.flare).not.toHaveBeenCalled()
    gust.update(0.02)
    expect(nearbyGround.world.campfire.flare).toHaveBeenCalledTimes(1)
  })

  it('skips fires outside the gust and campfires doused before the front arrives', () => {
    for (const setup of [
      castContext('ground', { x: 6.1, campfire: { x: 0, z: 0 } }),
      castContext('campfire', { campfire: { x: 4, z: 0, lit: false } }),
    ]) {
      new Wind().cast(setup.ctx).update(3.3)
      expect(setup.world.campfire.flare).not.toHaveBeenCalled()
      expect(setup.world.emberTarget).not.toHaveBeenCalled()
    }

    const { ctx, world } = castContext('campfire')
    world.emberTarget.mockReturnValue({ x: 5, z: 0 })
    const timeline = new Wind().cast(ctx)
    timeline.update(0.8)
    world.campfire.lit = false
    timeline.update(2.51)
    expect(world.campfire.flare).not.toHaveBeenCalled()
    expect(world.igniteEmber).not.toHaveBeenCalled()
  })

  it('flares and carries embers at gust start with reduced motion', () => {
    const { ctx, world } = castContext('campfire', { reduced: true })

    new Wind().cast(ctx).update(0.8)

    expect(world.campfire.flare).toHaveBeenCalledTimes(1)
    expect(world.emberIgnite).toHaveBeenCalledExactlyOnceWith(
      world.campfire,
      ctx.rng,
      1,
      4.5,
      { x: 1, z: 0 },
      WIND.emberHalfAngle,
    )
  })

  it('fans every pre-existing burning tree and hut in the gust as an ember source', () => {
    const burningTree: StubTree = {
      kind: 'tree',
      x: 2,
      z: 0,
      burning: true,
      flare: vi.fn(),
      sway: vi.fn(),
    }
    const newlyIgnited: StubTree = {
      kind: 'tree',
      x: 3,
      z: 0,
      burning: false,
      flare: vi.fn(),
      sway: vi.fn(),
    }
    const burningHut: StubHut = { kind: 'hut', x: 6, z: 0, burning: true, flare: vi.fn() }
    const outsideHut: StubHut = { kind: 'hut', x: 11, z: 0, burning: true, flare: vi.fn() }
    const { ctx, world } = castContext('ground', {
      x: 4,
      z: 0,
      campfire: { x: 99, z: 99 },
      trees: [burningTree, newlyIgnited],
      huts: [burningHut, outsideHut],
    })
    world.emberTarget.mockReturnValueOnce(newlyIgnited)
    world.igniteEmber.mockImplementationOnce(() => { newlyIgnited.burning = true })
    const timeline = new Wind().cast(ctx)

    timeline.update(0.8)
    expect(world.emberTarget.mock.calls.map(([source]) => source)).toEqual([burningTree, burningHut])
    expect(burningTree.flare).not.toHaveBeenCalled()
    expect(burningHut.flare).not.toHaveBeenCalled()

    timeline.update(0.54)
    expect(burningTree.flare).toHaveBeenCalledWith(2, 3)
    expect(burningHut.flare).not.toHaveBeenCalled()
    expect(world.igniteEmber).not.toHaveBeenCalled()

    timeline.update(0.61)
    expect(burningHut.flare).toHaveBeenCalledWith(2, 3)
    expect(world.igniteEmber).toHaveBeenCalledExactlyOnceWith(newlyIgnited)
    expect(newlyIgnited.flare).not.toHaveBeenCalled()
    expect(outsideHut.flare).not.toHaveBeenCalled()
  })

  it('tumbles every villager inside the gust exactly once, including on a direct target', () => {
    const targeted: StubVillager = { x: 4.6, z: 0, tumble: vi.fn() }
    const nearby: StubVillager = { x: 7, z: 0, tumble: vi.fn() }
    const outside: StubVillager = { x: 10.1, z: 0, tumble: vi.fn() }
    const { ctx } = castContext('villager', {
      villagers: [targeted, nearby, outside],
    })

    const timeline = new Wind().cast(ctx)
    timeline.update(1.65)
    expect(targeted.tumble).not.toHaveBeenCalled()
    expect(nearby.tumble).not.toHaveBeenCalled()

    timeline.update(0.05)
    expect(targeted.tumble).toHaveBeenCalledExactlyOnceWith({ x: 2, z: 0 })
    expect(nearby.tumble).not.toHaveBeenCalled()
    timeline.update(0.31)
    expect(nearby.tumble).toHaveBeenCalledTimes(1)
    expect(outside.tumble).not.toHaveBeenCalled()
  })

  it('tumbles villagers inside the gust when the reticle resolves to something else', () => {
    const first: StubVillager = { x: 2, z: 0, tumble: vi.fn() }
    const second: StubVillager = { x: 8, z: 0, tumble: vi.fn() }
    const { ctx } = castContext('ground', {
      villagers: [first, second],
      x: 4,
      z: 0,
    })

    const timeline = new Wind().cast(ctx)
    timeline.update(1.34)
    expect(first.tumble).toHaveBeenCalledTimes(1)
    expect(second.tumble).not.toHaveBeenCalled()
    timeline.update(0.8)
    expect(second.tumble).toHaveBeenCalledTimes(1)
  })

  it.each(['pond', 'crater', 'hut'])('stages the %s particles when the front arrives', target => {
    const { ctx, world, burst } = castContext(target, {
      huts: [{ kind: 'hut', x: 4.8, z: 0, burning: false, flare: vi.fn() }],
    })
    const timeline = new Wind().cast(ctx)
    const arrival = target === 'hut' ? 1.7067 : 1.6

    timeline.update(arrival - 0.02)
    expect(burst).not.toHaveBeenCalled()
    timeline.update(0.03)
    expect(burst).toHaveBeenCalledTimes(1)
    expect(world.dropFruitFrom).not.toHaveBeenCalled()
    expect(world.emberTarget).not.toHaveBeenCalled()
    expect(world.villagerAt).not.toHaveBeenCalled()
  })

  it('disposes the leaves as soon as the gust ends', () => {
    const { ctx } = castContext('ground')
    const timeline = new Wind().cast(ctx)
    const gust = ctx.island.group.getObjectByName('wind-leaves')
    if (!(gust instanceof THREE.InstancedMesh)) throw new Error('Missing wind leaves')
    const dispose = vi.spyOn(gust, 'dispose')

    const gustEnd = WIND.anticipationSeconds + WIND.gustSeconds
    timeline.update(gustEnd - 0.01)
    expect(dispose).not.toHaveBeenCalled()
    timeline.update(0.01)

    expect(timeline.done).toBe(true)
    expect(ctx.island.group.getObjectByName('wind-leaves')).toBeUndefined()
    expect(dispose).toHaveBeenCalledOnce()
    expect(new Wind().cooldown).toBe(3)
  })
})
