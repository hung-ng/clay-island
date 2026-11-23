import * as THREE from 'three'
import { Timeline } from '../core/timeline'
import { clayMaterial } from '../fx/clayMaterial'
import { wobble } from '../fx/wobble'
import { PALETTE } from '../ui/tokens'
import { resolveInteraction } from './matrix'
import { applyInteractions } from './outcomes'
import { impactContext, type Power, type CastCtx } from './power'

const FALL_SECONDS = 1.2
const ROCK_RADIUS = 1.05
const ROCK_WOBBLE = 0.16
const RIM_SCALE = 1.16
const RIM_RADIUS = (ROCK_RADIUS + ROCK_WOBBLE) * RIM_SCALE

type AnimatedActor = {
  start(): void
  remove(): void
}

type Flight = AnimatedActor & { update(): void }

function growingShadow(parent: THREE.Object3D, x: number, y: number, z: number): AnimatedActor {
  const geometry = new THREE.CircleGeometry(1, 32)
  const material = new THREE.MeshBasicMaterial({
    color: PALETTE.scorch,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'meteor-shadow'
  mesh.position.set(x, y + 0.045, z)
  mesh.rotation.x = -Math.PI / 2
  mesh.scale.setScalar(0.2)
  parent.add(mesh)

  let startedAt = Number.POSITIVE_INFINITY
  let removed = false
  mesh.onBeforeRender = () => {
    if (!Number.isFinite(startedAt)) return
    const progress = Math.min(1, (performance.now() - startedAt) / (FALL_SECONDS * 1000))
    const scale = THREE.MathUtils.lerp(0.2, 2.6, progress)
    mesh.scale.setScalar(scale)
    material.opacity = THREE.MathUtils.lerp(0.18, 0.48, progress)
  }

  return {
    start: () => { startedAt = performance.now() },
    remove: () => {
      if (removed) return
      removed = true
      parent.remove(mesh)
      geometry.dispose()
      material.dispose()
    },
  }
}

function entryPoint(parent: THREE.Object3D, camera: THREE.PerspectiveCamera, target: THREE.Vector3): THREE.Vector3 {
  camera.updateWorldMatrix(true, false)
  const viewProjection = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const clip = (local: THREE.Vector3): THREE.Vector4 => {
    const p = parent.localToWorld(local)
    return new THREE.Vector4(p.x, p.y, p.z, 1).applyMatrix4(viewProjection)
  }
  const landing = clip(target.clone())
  const high = clip(new THREE.Vector3(target.x + 6, 40, target.z - 6))
  const limit = (top: number, pad: number): number => {
    const highAbove = high.y - top * high.w + pad
    const landingBelow = top * landing.w - landing.y - pad
    if (highAbove <= 0) return 1
    if (landingBelow <= 0) return 0
    return landingBelow / (highAbove + landingBelow)
  }
  const projection = camera.projectionMatrix.elements
  // Allow for the glowing rim as well as the center, especially at close zoom.
  const edge = 0.99
  const headroom = RIM_RADIUS * Math.hypot(projection[5]!, projection[9]! + edge)
  const top = THREE.MathUtils.clamp(landing.y / landing.w + 0.22, 0.84, edge)
  const available = Math.max(0, edge * landing.w - landing.y)
  const fraction = Math.min(limit(top, 0), limit(edge, Math.min(headroom, available * 0.65)))
  const entry = landing.clone().lerp(high, fraction)
  const sideRoom = RIM_RADIUS * Math.hypot(projection[0]!, Math.abs(projection[8]!) + edge)
  const nearest = Math.max(camera.near + RIM_RADIUS, headroom / edge, sideRoom / edge)
  const farthest = camera.far - RIM_RADIUS
  if (entry.w < nearest || entry.w > farthest || entry.y / entry.w < 0.5) {
    // At steep angles the high endpoint can pass behind the eye or project below the sky.
    // Use the landing depth to place the rim inside the top of the view.
    const depth = THREE.MathUtils.clamp(landing.w, nearest, farthest)
    entry.set(
      landing.x / landing.w * depth,
      Math.min(top, edge - headroom / depth) * depth,
      projection[14]! - projection[10]! * depth,
      depth,
    )
  }
  const side = THREE.MathUtils.clamp(edge - sideRoom / entry.w, 0, 0.82)
  const ndc = new THREE.Vector3(
    THREE.MathUtils.clamp(entry.x / entry.w, -side, side),
    entry.y / entry.w,
    entry.z / entry.w,
  )
  return parent.worldToLocal(ndc.unproject(camera))
}

function fallingMeteor(parent: THREE.Object3D, ctx: CastCtx, y0: number, camera: THREE.PerspectiveCamera): Flight {
  const geometry = wobble(new THREE.IcosahedronGeometry(ROCK_RADIUS, 1), ctx.rng, ROCK_WOBBLE)
  const coreMaterial = clayMaterial(PALETTE.scorch)
  // The molten rim is over-bright so the bloom pass gives the rock a corona.
  const rimMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(PALETTE.ember).multiplyScalar(2.6),
    side: THREE.BackSide,
  })
  const core = new THREE.Mesh(geometry, coreMaterial)
  const rim = new THREE.Mesh(geometry, rimMaterial)
  rim.scale.setScalar(RIM_SCALE)
  core.castShadow = true

  const light = new THREE.PointLight(PALETTE.ember, ctx.lowFx ? 3.5 : 14, 16)
  const group = new THREE.Group()
  group.name = 'falling-meteor'
  group.visible = false
  group.add(rim, core, light)
  parent.add(group)

  const from = new THREE.Vector3()
  const to = new THREE.Vector3(ctx.x, y0, ctx.z)
  let startedAt = Number.POSITIVE_INFINITY
  let lastTrail = Number.NEGATIVE_INFINITY
  let removed = false
  const update = (): void => {
    const now = performance.now()
    const progress = Math.min(1, (now - startedAt) / (FALL_SECONDS * 1000))
    group.position.lerpVectors(from, to, progress * progress)
    group.rotation.set(progress * 4.5, progress * 6.2, progress * 2.8)
    if (now - lastTrail < 33 || ctx.reducedMotion()) return
    lastTrail = now
    const { x, y, z } = group.position
    ctx.fx.sparks?.burst({
      x, y, z, n: 4, color: PALETTE.ember, speed: 1.4, gravity: -0.6, life: 0.5, size: 1.1, shape: 'sphere',
    })
    ctx.fx.particles.burst({
      x, y: y + 0.4, z, n: 1, color: PALETTE.stone, speed: 0.5, gravity: -1.4, life: 1.1, size: 2.6,
    })
  }

  return {
    start: () => {
      startedAt = performance.now()
      from.copy(entryPoint(parent, camera, to))
      group.position.copy(from)
      group.visible = true
    },
    update,
    remove: () => {
      if (removed) return
      removed = true
      parent.remove(group)
      geometry.dispose()
      coreMaterial.dispose()
      rimMaterial.dispose()
    },
  }
}

function dustRing(parent: THREE.Object3D, x: number, y: number, z: number): void {
  const geometry = new THREE.RingGeometry(0.72, 1, 48)
  const material = new THREE.MeshBasicMaterial({
    color: PALETTE.dirt,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  const ring = new THREE.Mesh(geometry, material)
  ring.name = 'meteor-dust-ring'
  // Cleanup is driven by onBeforeRender; keep the ring renderable at edge casts
  // so a culled ring cannot remain allocated forever.
  ring.frustumCulled = false
  ring.position.set(x, y + 0.12, z)
  ring.rotation.x = -Math.PI / 2
  ring.scale.setScalar(0.45)
  parent.add(ring)

  const startedAt = performance.now()
  ring.onBeforeRender = () => {
    const progress = Math.min(1, (performance.now() - startedAt) / 850)
    ring.scale.setScalar(THREE.MathUtils.lerp(0.45, 4.2, progress))
    material.opacity = (1 - progress) * 0.5
    if (progress < 1) return
    parent.remove(ring)
    geometry.dispose()
    material.dispose()
  }
}

export class Meteor implements Power {
  readonly id = 'meteor' as const
  readonly cooldown = 6
  private flight: Flight | null = null

  constructor(private readonly camera: THREE.PerspectiveCamera) {}

  updateVisuals(): void { this.flight?.update() }

  cast(ctx: CastCtx): Timeline {
    const y0 = ctx.island.sampleHeight(ctx.x, ctx.z)
    const parent = ctx.island.group
    const shadow = growingShadow(parent, ctx.x, y0, ctx.z)
    const rock = fallingMeteor(parent, ctx, y0, this.camera)
    const atRisk = new Set<(typeof ctx.world.villagers)[number]>()

    return new Timeline()
      .at(0, () => {
        for (const villager of ctx.world.villagers) {
          if (villager.alive && Math.hypot(villager.x - ctx.x, villager.z - ctx.z) <= 3) {
            atRisk.add(villager)
          }
        }
        ctx.bus.emit({ type: 'power:anticipate', power: this.id, x: ctx.x, z: ctx.z })
        ctx.world.warnNear(ctx.x, ctx.z, 9, 4.5)
        ctx.world.startleNear(ctx.x, ctx.z, 4.5)
      })
      .at(0, () => shadow.start())
      .at(0, () => {
        rock.start()
        this.flight = rock
      })
      .at(FALL_SECONDS, () => {
        this.flight = null
        const impact = impactContext(ctx)
        rock.remove()
        shadow.remove()
        ctx.fx.shake.add(0.9, 0.6)
        const particleY = y0
        ctx.fx.particles.burst({
          x: ctx.x, y: particleY, z: ctx.z, n: 160,
          color: PALETTE.dirt, speed: 9, gravity: 14, life: 1.4,
        })
        ctx.fx.particles.burst({
          x: ctx.x, y: particleY, z: ctx.z, n: 40,
          color: PALETTE.scorch, speed: 5, gravity: 3, life: 2.2,
        })
        ctx.fx.sparks?.burst({
          x: ctx.x, y: particleY + 0.3, z: ctx.z, n: 70,
          color: PALETTE.ember, speed: 8, gravity: 9, life: 0.9, size: 1.2, shape: 'sphere',
        })
        const dug = ctx.island.addCrater({ x: ctx.x, z: ctx.z, radius: 2.8, depth: 1.3 })
        ctx.world.clearFlowersNear(ctx.x, ctx.z, 2.8)
        if (dug) {
          ctx.world.reground()
          ctx.bus.emit({ type: 'crater:created', x: ctx.x, z: ctx.z })
          ctx.world.refloodBasins(ctx.rng, ctx.lowFx)
        }
        ctx.island.scorch(ctx.x, ctx.z, 3.4)
        ctx.bus.emit({
          type: 'power:impact', power: this.id, target: impact.kind, x: ctx.x, z: ctx.z,
        })
        applyInteractions(resolveInteraction(this.id, impact.kind), impact, y0)
        for (const villager of ctx.world.villagers) {
          if (villager.alive && Math.hypot(villager.x - ctx.x, villager.z - ctx.z) <= 4.5) {
            villager.cower()
          }
        }
        for (const villager of atRisk) {
          if (villager.alive && Math.hypot(villager.x - ctx.x, villager.z - ctx.z) > 3) {
            ctx.bus.emit({ type: 'villager:escaped' })
            break
          }
        }
      })
      .at(1.3, () => ctx.world.igniteNear(ctx.x, ctx.z, 3.2, ctx.rng, 0.6))
      .at(1.5, () => dustRing(parent, ctx.x, y0, ctx.z))
      .at(4.2, () => {
        rock.remove()
        shadow.remove()
      })
  }
}
