import * as THREE from 'three'
import { Timeline } from '../core/timeline'
import { PALETTE } from '../ui/tokens'
import { ISLAND_RADIUS } from '../world/island'
import { resolveInteraction } from './matrix'
import { applyInteractions } from './outcomes'
import { impactContext, type Power, type CastCtx } from './power'

/** Wind gust tuning: one source for the module and the outcome handlers. */
export const WIND = {
  radius: 6,
  anticipationSeconds: 0.8,
  /** Let the crown begin bending before its fruit shakes loose. */
  fruitDropDelaySeconds: 0.25,
  gustSeconds: 2.5,
  /** Reduced motion keeps the outcomes but shortens the bounded gust. */
  reducedGustSeconds: 1.2,
  cooldown: 3,
  /** A fanned campfire throws one ember toward nearby intact fuel. */
  emberRadius: 4.5,
  emberChance: 1,
  /** Match ember targets to the visible downwind streaks. */
  emberHalfAngle: 50 * Math.PI / 180,
} as const

/** Outward from the island centre through the cast point: weather passing over. */
export function gustDirection(x: number, z: number): { x: number; z: number } {
  const length = Math.hypot(x, z)
  if (length < 1e-6) return { x: 1, z: 0 }
  return { x: x / length, z: z / length }
}

type GustActor = {
  start(): void
  settle(): void
  remove(): void
}

/** Tapered clay streaks travelling together across the gust's width. */
function gustField(ctx: CastCtx, reduced: boolean, gustSeconds: number): GustActor {
  const direction = gustDirection(ctx.x, ctx.z)
  const perpendicular = { x: -direction.z, z: direction.x }
  const geometry = new THREE.SphereGeometry(1, 16, 6)
  const vertices = geometry.attributes.position!
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i)
    const width = 0.7 + x * 0.45
    const arch = 1 - x * x
    vertices.setXYZ(
      i, x,
      vertices.getY(i) * width + arch * 1.3,
      vertices.getZ(i) * width - arch * 1.8,
    )
  }
  geometry.computeVertexNormals()

  const lanes = [-4.4, -3.25, -2.2, -1.1, 0, 1.1, 2.2, 3.25, 4.4]
  const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })
  const sweep = new THREE.InstancedMesh(geometry, material, lanes.length * 2)
  sweep.name = 'wind-gust'
  sweep.frustumCulled = false
  sweep.visible = false
  ctx.island.group.add(sweep)

  const streak = new THREE.Object3D()
  streak.rotation.y = Math.atan2(-direction.z, direction.x)
  const ice = new THREE.Color(PALETTE.rainDrop)
  const cream = new THREE.Color(PALETTE.cloud)
  for (let i = 0; i < sweep.count; i++) sweep.setColorAt(i, i % 2 === 0 ? ice : cream)

  let gustAt = 0
  let removed = false
  const place = (progress: number): void => {
    const intensity = reduced ? 1 : Math.sin(progress * Math.PI)
    material.opacity = reduced ? 0.95 : 0.22 + 0.76 * intensity
    for (let i = 0; i < lanes.length; i++) {
      const lane = lanes[i]!
      for (let line = 0; line < 2; line++) {
        const offset = (i % 3 - 1) * 0.9 - line * 2
        const along = reduced ? offset + 0.6 : -4.8 + progress * 10 + offset
        const cross = lane + line * 0.23
        const x = ctx.x + direction.x * along + perpendicular.x * cross
        const z = ctx.z + direction.z * along + perpendicular.z * cross
        const edge = THREE.MathUtils.clamp((ISLAND_RADIUS - Math.hypot(x, z)) / 1.2, 0, 1)
        const length = (line === 0 ? 2.45 : 1.05) * (0.65 + 0.35 * intensity)
        streak.position.set(x, ctx.island.sampleHeight(x, z) + 0.82 + (i % 3) * 0.18, z)
        streak.scale.set(length * edge, 0.10 * edge, 0.26 * edge)
        streak.updateMatrix()
        sweep.setMatrixAt(i * 2 + line, streak.matrix)
      }
    }
    sweep.instanceMatrix.needsUpdate = true
  }

  if (!reduced) {
    sweep.onBeforeRender = () => {
      const progress = Math.min(1, (performance.now() - gustAt) / (gustSeconds * 1000))
      place(progress)
    }
  }

  return {
    start: () => {
      gustAt = performance.now()
      place(0)
      sweep.visible = true
    },
    settle: () => { sweep.visible = false },
    remove: () => {
      if (removed) return
      removed = true
      ctx.island.group.remove(sweep)
      sweep.dispose()
      geometry.dispose()
      material.dispose()
    },
  }
}

export class Wind implements Power {
  readonly id = 'wind' as const
  readonly cooldown = WIND.cooldown

  cast(ctx: CastCtx): Timeline {
    const reduced = ctx.reducedMotion()
    const gustSeconds = reduced ? WIND.reducedGustSeconds : WIND.gustSeconds
    const direction = gustDirection(ctx.x, ctx.z)
    const actor = gustField(ctx, reduced, gustSeconds)
    const y0 = ctx.island.sampleHeight(ctx.x, ctx.z)
    const gustEnd = WIND.anticipationSeconds + gustSeconds

    return new Timeline()
      .at(0, () => {
        ctx.bus.emit({ type: 'power:anticipate', power: this.id, x: ctx.x, z: ctx.z })
      })
      .at(WIND.anticipationSeconds, () => {
        const impact = impactContext(ctx)
        actor.start()
        for (const tree of ctx.world.trees) {
          if (!reduced && Math.hypot(tree.x - ctx.x, tree.z - ctx.z) <= WIND.radius) {
            tree.sway(direction.x, direction.z, gustSeconds)
          }
        }
        const directlyTargetedVillager = impact.kind === 'villager'
          ? ctx.world.villagerAt(ctx.x, ctx.z, 1.2)
          : null
        const tumbleFrom = {
          x: ctx.x - direction.x * 2,
          z: ctx.z - direction.z * 2,
        }
        for (const villager of ctx.world.villagers) {
          if (villager === directlyTargetedVillager) continue
          if (Math.hypot(villager.x - ctx.x, villager.z - ctx.z) <= WIND.radius) {
            villager.tumble(tumbleFrom)
          }
        }
        const campfire = ctx.world.campfire
        const campfireInGust = campfire.lit
          && Math.hypot(campfire.x - ctx.x, campfire.z - ctx.z) <= WIND.radius
        // Snapshot sources before any ember lands so a newly lit object cannot
        // propagate again during the same cast.
        const fireSources = [
          ...(campfireInGust ? [campfire] : []),
          ...ctx.world.trees.filter(tree => (
            tree.burning
            && Math.hypot(tree.x - ctx.x, tree.z - ctx.z) <= WIND.radius
          )),
          ...ctx.world.huts.filter(hut => (
            hut.burning
            && Math.hypot(hut.x - ctx.x, hut.z - ctx.z) <= WIND.radius
          )),
        ]
        if (campfireInGust) {
          // Reuse the matrix recipe for both direct and nearby hits so the
          // radius gate remains the sole owner and the fire fans exactly once.
          applyInteractions(resolveInteraction(this.id, 'campfire'), impact, y0)
        }
        for (const source of fireSources) {
          if (source.kind !== 'campfire') source.flare(2, 3)
          ctx.world.emberIgnite(
            source,
            ctx.rng,
            WIND.emberChance,
            WIND.emberRadius,
            direction,
            WIND.emberHalfAngle,
          )
        }
        if (impact.kind === 'pond') {
          ctx.fx.particles.burst({
            x: ctx.x,
            y: y0 + 0.15,
            z: ctx.z,
            n: ctx.lowFx ? 8 : 20,
            color: PALETTE.water,
            speed: 2.6,
            gravity: 2,
            size: 0.5,
            life: 0.8,
            shape: 'ring',
          })
        }
        if (impact.kind === 'crater') {
          ctx.fx.particles.burst({
            x: ctx.x,
            y: y0 + 0.2,
            z: ctx.z,
            n: ctx.lowFx ? 8 : 24,
            color: PALETTE.dirt,
            speed: 1.4,
            gravity: -0.6,
            size: 0.8,
            life: 1.2,
          })
        }
        ctx.bus.emit({
          type: 'power:impact',
          power: this.id,
          target: impact.kind,
          x: ctx.x,
          z: ctx.z,
        })
        if (impact.kind !== 'campfire') {
          applyInteractions(resolveInteraction(this.id, impact.kind), impact, y0)
        }
      })
      .at(WIND.anticipationSeconds + WIND.fruitDropDelaySeconds, () => {
        ctx.world.dropFruitNear(ctx.x, ctx.z, WIND.radius, ctx.rng, ctx.lowFx)
      })
      .at(gustEnd, () => actor.settle())
      .at(gustEnd + 1, () => actor.remove())
  }
}
