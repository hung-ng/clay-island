import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { CAMERA_LIMITS, islandFraming } from '../camera/policy'
import { EventBus } from '../core/events'
import { RNG } from '../core/rng'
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
    } as unknown as CastCtx)

    timeline.update(0)

    expect(world.startleNear).toHaveBeenCalledWith(0, 0, 4.5)
    expect(world.warnNear).toHaveBeenCalledWith(0, 0, 9, 4.5)
  })
})

describe('Meteor flight', () => {
  it.each([
    { width: 1920, height: 1080, top: 46, bottom: 116 },
    { width: 390, height: 844, top: 46, bottom: 148 },
    { width: 1280, height: 720, top: 46, bottom: 116, orbit: true },
    { width: 390, height: 844, top: 46, bottom: 148, steepYaw: 0 },
    { width: 390, height: 844, top: 46, bottom: 148, steepYaw: Math.PI * 0.75 },
  ])('descends in frame at $width × $height', ({ width, height, top, bottom, orbit, steepYaw }) => {
    const { home, homeLens } = islandFraming(width, height, top, bottom)
    const camera = new THREE.PerspectiveCamera(homeLens.fov, width / height, 0.1, 200)
    camera.setViewOffset(width, height, 0, homeLens.offsetY, width, height)
    if (orbit) camera.position.set(-9, 7, 7)
    else camera.position.copy(home.position)
    camera.lookAt(0, 2, 0)

    const group = new THREE.Group()
    group.position.y = 0.25
    group.rotation.y = 0.4
    const ctx = context('ground')
    if (steepYaw !== undefined) {
      const aim = new THREE.Vector3(0, 2.8, 0)
      camera.position.setFromSphericalCoords(CAMERA_LIMITS.minDistance, CAMERA_LIMITS.minPolarAngle, steepYaw)
        .add(aim)
      camera.lookAt(aim)
      camera.updateMatrixWorld()
      const ray = new THREE.Raycaster()
      ray.setFromCamera(new THREE.Vector2(184 / width * 2 - 1, 1 - 684 / height * 2), camera)
      const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -2.25), new THREE.Vector3())!
      const local = group.worldToLocal(hit)
      ctx.x = local.x
      ctx.z = local.z
    }
    const cast = {
      ...ctx,
      bus: new EventBus(),
      island: { group, sampleHeight: () => 2, addCrater: () => false, scorch: vi.fn() },
      rng: new RNG(4),
      world: {
        villagers: [],
        resolveTarget: () => 'ground',
        warnNear: vi.fn(),
        startleNear: vi.fn(),
        clearFlowersNear: vi.fn(),
      },
      fx: { ...ctx.fx, shake: { add: vi.fn() } },
      reducedMotion: () => true,
    } as unknown as CastCtx

    const now = vi.spyOn(performance, 'now').mockReturnValue(0)
    try {
      const meteor = new Meteor(camera)
      const timeline = meteor.cast(cast)
      timeline.update(0)
      const rock = group.getObjectByName('falling-meteor')!
      expect(rock.visible).toBe(true)
      const screen = () => rock.getWorldPosition(new THREE.Vector3()).project(camera)
      const entry = screen()
      expect(entry.y).toBeGreaterThan(steepYaw !== undefined ? 0.48 : orbit ? 0.55 : 0.7)
      expect(entry.y).toBeLessThan(0.99)
      expect(Math.abs(entry.x)).toBeLessThan(0.9)
      expect(rock.position.y).toBeGreaterThan(2)

      const rim = rock.children[0] as THREE.Mesh
      const vertices = rim.geometry.attributes.position!
      rock.updateWorldMatrix(true, true)
      const vertex = new THREE.Vector3()
      for (let index = 0; index < vertices.count; index++) {
        vertex.fromBufferAttribute(vertices, index).applyMatrix4(rim.matrixWorld).project(camera)
        expect(Math.abs(vertex.x)).toBeLessThan(1)
        expect(Math.abs(vertex.y)).toBeLessThan(1)
      }

      now.mockReturnValue(850)
      meteor.updateVisuals()
      const descent = screen()
      expect(descent.y).toBeLessThan(entry.y - 0.15)
      expect(descent.y).toBeGreaterThan(-1)
      expect(Math.abs(descent.x)).toBeLessThan(1)
      expect(cast.fx.particles.burst).not.toHaveBeenCalled()

      timeline.update(1.19)
      expect(group.getObjectByName('falling-meteor')).toBe(rock)
      expect(group.getObjectByName('meteor-shadow')).toBeDefined()
      timeline.update(0.01)
      expect(group.getObjectByName('falling-meteor')).toBeUndefined()
      expect(group.getObjectByName('meteor-shadow')).toBeUndefined()
    } finally {
      now.mockRestore()
    }
  })
})
