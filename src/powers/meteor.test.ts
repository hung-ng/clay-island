import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { CAMERA_LIMITS, islandFraming } from '../camera/policy'
import { EventBus } from '../core/events'
import { RNG } from '../core/rng'
import { islandSurfaceY } from '../world/island'
import { resolveInteraction } from './matrix'
import { Meteor } from './meteor'
import { applyInteractions } from './outcomes'
import type { CastCtx } from './power'

vi.mock('../fx/clayMaterial', async () => {
  const actual = await import('three')
  return {
    clayMaterial: vi.fn((color: THREE.ColorRepresentation) => (
      new actual.MeshToonMaterial({ color })
    )),
  }
})

function context(kind: CastCtx['kind']): CastCtx {
  return {
    x: 2,
    z: 3,
    kind,
    power: 'meteor',
    world: {
      igniteTarget: vi.fn(),
      destroyTarget: vi.fn(),
      killVillagerNear: vi.fn(),
      emptyPondAt: vi.fn(() => true),
      scatterCampfire: vi.fn(),
    },
    island: { group: { position: { y: 0.25 } } },
    fx: { particles: { burst: vi.fn() } },
  } as unknown as CastCtx
}

describe('Meteor target outcomes', () => {
  it('obliterates a directly hit tree without setting it alight', () => {
    const ctx = context('tree')

    applyInteractions(resolveInteraction('meteor', ctx.kind), ctx, 1.5)

    expect(ctx.world.destroyTarget).toHaveBeenCalledWith('tree', 2, 3)
    expect(ctx.world.igniteTarget).not.toHaveBeenCalled()
  })

  it('destroys a directly hit hut', () => {
    const ctx = context('hut')

    applyInteractions(resolveInteraction('meteor', ctx.kind), ctx, 1.5)

    expect(ctx.world.destroyTarget).toHaveBeenCalledWith('hut', 2, 3)
  })

  it('kills a villager caught at the impact point', () => {
    const ctx = context('villager')

    applyInteractions(resolveInteraction('meteor', ctx.kind), ctx, 1.5)

    expect(ctx.world.killVillagerNear).toHaveBeenCalledWith(2, 3, 3, 'meteor')
  })

  it('empties a pond and releases a visible steam burst', () => {
    const ctx = context('pond')

    applyInteractions(resolveInteraction('meteor', ctx.kind), ctx, 1.5)

    expect(ctx.world.emptyPondAt).toHaveBeenCalledWith(2, 3)
    expect(ctx.fx.particles.burst).toHaveBeenCalledWith(expect.objectContaining({
      x: 2,
      y: 1.5,
      z: 3,
    }))
  })

  it('scatters a directly hit campfire', () => {
    const ctx = context('campfire')

    applyInteractions(resolveInteraction('meteor', ctx.kind), ctx, 1.5)

    expect(ctx.world.scatterCampfire).toHaveBeenCalled()
  })

  it.each(['ground', 'crater'] as const)('leaves %s to the crater effect', (kind) => {
    const ctx = context(kind)

    applyInteractions(resolveInteraction('meteor', ctx.kind), ctx, 1.5)

    expect(ctx.world.destroyTarget).not.toHaveBeenCalled()
    expect(ctx.world.killVillagerNear).not.toHaveBeenCalled()
    expect(ctx.world.emptyPondAt).not.toHaveBeenCalled()
    expect(ctx.world.scatterCampfire).not.toHaveBeenCalled()
  })
})

describe('Meteor warning rings', () => {
  it('startles the blast ring and only warns the safe ring', () => {
    const world = {
      warnNear: vi.fn(),
      startleNear: vi.fn(),
      villagers: [],
    }
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(20, 10, 20)
    camera.lookAt(0, 0, 0)
    const meteor = new Meteor(camera)
    const timeline = meteor.cast({
      x: 0,
      z: 0,
      kind: 'ground',
      power: 'meteor',
      world,
      island: { sampleHeight: () => 0, group: new THREE.Group() },
      scene: new THREE.Scene(),
      fx: {
        particles: { burst: vi.fn() },
        shake: { add: vi.fn() },
        flash: vi.fn(),
      },
      bus: new EventBus(),
      rng: new RNG(1),
      lowFx: false,
      reducedMotion: () => true,
    } as unknown as CastCtx)

    timeline.update(0)

    expect(world.startleNear).toHaveBeenCalledWith(0, 0, 4.5)
    expect(world.warnNear).toHaveBeenCalledWith(0, 0, 9, 4.5)
  })
})

function flightContext(group: THREE.Group, x: number, z: number, y: number, animated = false): CastCtx {
  const ctx = context('ground')
  return {
    ...ctx, x, z,
    bus: new EventBus(),
    island: { group, sampleHeight: () => y, addCrater: () => false, scorch: vi.fn() },
    rng: new RNG(4),
    world: {
      villagers: [],
      resolveTarget: () => 'ground',
      warnNear: vi.fn(),
      startleNear: vi.fn(),
      clearFlowersNear: vi.fn(),
      igniteNear: vi.fn(),
    },
    fx: { ...ctx.fx, shake: { add: vi.fn() } },
    reducedMotion: () => !animated,
  } as unknown as CastCtx
}

describe('Meteor flight', () => {
  it.each([
    { width: 1440, height: 900, bottom: 116, targetX: -0.31, animated: true },
    { width: 1440, height: 900, bottom: 116, targetX: 0.31 },
    { width: 390, height: 844, bottom: 148, targetX: -0.28 },
    { width: 1280, height: 720, bottom: 116, targetX: 0.25, orbit: true },
    { width: 390, height: 844, bottom: 148, targetX: 0.18, steepYaw: 0 },
    { width: 390, height: 844, bottom: 148, targetX: -0.18, steepYaw: Math.PI * 0.75 },
  ])('descends diagonally toward x=$targetX at $width × $height', ({ width, height, bottom, targetX, orbit, steepYaw, animated }) => {
    const { home, homeLens } = islandFraming(width, height, 46, bottom)
    const camera = new THREE.PerspectiveCamera(homeLens.fov, width / height, 0.1, 200)
    camera.setViewOffset(width, height, 0, homeLens.offsetY, width, height)
    if (orbit) camera.position.set(-9, 7, 7)
    else camera.position.copy(home.position)
    camera.lookAt(0, 2, 0)

    const group = new THREE.Group()
    group.position.y = 0.25
    group.rotation.y = 0.4
    const aim = new THREE.Vector3(0, 2.8, 0)
    if (steepYaw !== undefined) {
      camera.position.setFromSphericalCoords(CAMERA_LIMITS.minDistance, CAMERA_LIMITS.minPolarAngle, steepYaw)
        .add(aim)
    }
    camera.lookAt(aim)
    camera.updateMatrixWorld()
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(targetX, -0.38), camera)
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -2.25), new THREE.Vector3())!
    const target = group.worldToLocal(hit)
    const cast = flightContext(group, target.x, target.z, 2, animated)

    const meteor = new Meteor(camera)
    const timeline = meteor.cast(cast)
    timeline.update(0)
    const rock = group.getObjectByName('falling-meteor')!
    const from = rock.position.clone()
    const to = new THREE.Vector3(cast.x, 2, cast.z)
    const rise = from.clone().sub(to)
    expect(rise.y).toBeCloseTo(100)
    expect(Math.atan2(Math.hypot(rise.x, rise.z), rise.y) * 180 / Math.PI).toBeCloseTo(35)

    const worldPosition = new THREE.Vector3()
    const screen = () => rock.getWorldPosition(worldPosition).project(camera)
    const apparentSize = () => rock.scale.x / -rock.getWorldPosition(worldPosition).applyMatrix4(camera.matrixWorldInverse).z
    const initial = screen().clone()
    expect(Math.abs(initial.x) > 1 || Math.abs(initial.y) > 1 || Math.abs(initial.z) > 1).toBe(true)

    timeline.update(0.34)
    meteor.updateVisuals()
    const entry = screen().clone()
    const entrySize = apparentSize()
    expect(entry.y).toBeGreaterThan(0.65)
    expect(entry.y).toBeLessThan(1)
    expect(entry.x * targetX).toBeLessThan(0)
    expect(Math.abs(entry.x)).toBeLessThan(0.7)

    const shadow = group.getObjectByName('meteor-shadow') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
    const earlyShadow = shadow.material.opacity
    const nearSky = rock.position.clone()
    timeline.update(0.22)
    meteor.updateVisuals()
    const descent = screen().clone()
    const middle = rock.position.clone()
    expect(descent.y).toBeLessThan(entry.y - 0.16)
    expect(Math.abs(descent.x - targetX)).toBeLessThan(Math.abs(entry.x - targetX))
    expect(apparentSize()).toBeGreaterThan(entrySize)
    expect(shadow.material.opacity).toBeGreaterThan(earlyShadow)

    timeline.update(0.22)
    meteor.updateVisuals()
    expect(middle.distanceTo(rock.position)).toBeGreaterThan(nearSky.distanceTo(middle))
    expect(shadow.material.opacity).toBeGreaterThan(0.39)
    const trail = group.getObjectByName('meteor-fire-trail') as THREE.InstancedMesh | undefined
    expect(cast.fx.particles.burst).not.toHaveBeenCalled()
    if (animated) {
      if (!trail) throw new Error('Missing the Meteor trail')
      expect(trail.count).toBe(11)
      const matrix = new THREE.Matrix4()
      const puff = new THREE.Vector3()
      const towardEntry = from.clone().sub(to).normalize()
      const appearance = trail.geometry.attributes.puffAppearance!
      let visibleReach = 0
      for (let index = 0; index < trail.count; index++) {
        trail.getMatrixAt(index, matrix)
        puff.setFromMatrixPosition(matrix).sub(rock.position)
        const lag = puff.dot(towardEntry)
        expect(lag).toBeGreaterThan(0)
        expect(puff.length()).toBeLessThan(7)
        if (appearance.getX(index) > 0.1) visibleReach = Math.max(visibleReach, lag)
      }
      expect(visibleReach).toBeGreaterThan(5)
    } else {
      expect(trail).toBeUndefined()
    }

    timeline.update(0.07)
    expect(group.getObjectByName('falling-meteor')).toBe(rock)
    expect(group.getObjectByName('meteor-shadow')).toBeDefined()
    timeline.update(0.01)
    expect(group.getObjectByName('falling-meteor')).toBeUndefined()
    expect(group.getObjectByName('meteor-shadow')).toBeUndefined()
  })

  it.each([-6, -10])('enters early on the opposite half at closest portrait zoom for (3, %s)', (z) => {
    const { homeLens } = islandFraming(390, 844, 64, 148)
    const camera = new THREE.PerspectiveCamera(homeLens.fov, 390 / 844, 0.1, 200)
    camera.setViewOffset(390, 844, 0, homeLens.offsetY, 390, 844)
    const aim = new THREE.Vector3(0, 2.8, 0)
    camera.position.setFromSphericalCoords(CAMERA_LIMITS.minDistance, CAMERA_LIMITS.minPolarAngle, 0).add(aim)
    camera.lookAt(aim)
    camera.updateMatrixWorld()

    const group = new THREE.Group()
    const y = islandSurfaceY(3, z)
    const landing = new THREE.Vector3(3, y, z).project(camera)
    expect(landing.x).toBeGreaterThan(0)
    expect(landing.y).toBeLessThan(1)
    const meteor = new Meteor(camera)
    const timeline = meteor.cast(flightContext(group, 3, z, y))
    timeline.update(0)
    const rock = group.getObjectByName('falling-meteor')!
    let entry: THREE.Vector3 | undefined
    for (let frame = 1; frame <= 10; frame++) {
      timeline.update(1 / 30)
      meteor.updateVisuals()
      const screen = rock.getWorldPosition(new THREE.Vector3()).project(camera)
      if (Math.max(Math.abs(screen.x), Math.abs(screen.y), Math.abs(screen.z)) > 1) continue
      entry = screen
      break
    }
    expect(entry).toBeDefined()
    expect(entry!.x).toBeLessThan(0)
  })

  it('keeps the rock and its shadow at the same phase during a replay pause', () => {
    const camera = new THREE.PerspectiveCamera(35, 1.6, 0.1, 200)
    camera.position.set(29, 12, 6)
    camera.lookAt(0, 2, 0)
    const group = new THREE.Group()
    const meteor = new Meteor(camera)
    const now = vi.spyOn(performance, 'now').mockReturnValue(0)
    try {
      const timeline = meteor.cast(flightContext(group, 0, 0, 2))
      timeline.update(0)
      now.mockReturnValue(420)
      timeline.update(0.42)
      meteor.updateVisuals()
      const rock = group.getObjectByName('falling-meteor')!
      const shadow = group.getObjectByName('meteor-shadow')!
      const before = rock.position.clone()
      const shadowBefore = shadow.scale.x

      now.mockReturnValue(15_000)
      meteor.updateVisuals()
      expect(rock.position.equals(before)).toBe(true)
      expect(shadow.scale.x).toBe(shadowBefore)

      timeline.update(0.12)
      meteor.updateVisuals()
      expect(rock.position.y).toBeLessThan(before.y)
      expect(shadow.scale.x).toBeGreaterThan(shadowBefore)
    } finally {
      now.mockRestore()
    }
  })

  it('reuses the trail mesh across full-motion casts', () => {
    const camera = new THREE.PerspectiveCamera(35, 1.6, 0.1, 200)
    camera.position.set(29, 12, 6)
    camera.lookAt(0, 2, 0)
    const group = new THREE.Group()
    const meteor = new Meteor(camera)
    const first = meteor.cast(flightContext(group, 0, 4, 2, true))
    first.update(0)
    meteor.updateVisuals()
    const trail = group.getObjectByName('meteor-fire-trail')
    if (!(trail instanceof THREE.InstancedMesh)) throw new Error('Missing the Meteor trail')
    const appearance = trail.geometry.attributes.puffAppearance!
    const initialAppearance = Array.from(appearance.array)
    const initialPose = new THREE.Matrix4()
    trail.getMatrixAt(0, initialPose)
    first.update(0.54)
    meteor.updateVisuals()
    expect(Array.from(appearance.array)).not.toEqual(initialAppearance)
    first.update(4.2)
    expect(group.getObjectByName('meteor-fire-trail')).toBeUndefined()

    const second = meteor.cast(flightContext(group, 0, -4, 2, true))
    second.update(0)
    meteor.updateVisuals()
    expect(group.getObjectByName('meteor-fire-trail')?.id).toBe(trail.id)
    expect(Array.from(appearance.array)).toEqual(initialAppearance)
    const pose = new THREE.Matrix4()
    trail.getMatrixAt(0, pose)
    expect(pose.equals(initialPose)).toBe(false)
    const rock = group.getObjectByName('falling-meteor')!
    const heading = new THREE.Vector3(0, 2, -4).sub(rock.position).normalize()
    const behind = new THREE.Vector3().setFromMatrixPosition(pose).sub(rock.position)
    expect(behind.dot(heading)).toBeLessThan(0)
  })
})
