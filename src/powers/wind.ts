import * as THREE from 'three'
import { RNG } from '../core/rng'
import { Timeline } from '../core/timeline'
import { clayMaterial } from '../fx/clayMaterial'
import { GustWave } from '../fx/gust'
import { wobble } from '../fx/wobble'
import { PALETTE } from '../ui/tokens'
import { ISLAND_RADIUS } from '../world/island'
import type { Hut, Tree } from '../world/objects'
import { resolveInteraction } from './matrix'
import { applyInteractions } from './outcomes'
import { impactContext, type Power, type CastCtx } from './power'

/** Wind gust tuning: one source for the module and the outcome handlers. */
export const WIND = {
  radius: 6,
  anticipationSeconds: 0.8,
  /** Fruit shakes loose shortly after the gust reaches a tree. */
  fruitDropDelaySeconds: 0.25,
  gustSeconds: 2.5,
  /** Reduced motion keeps the outcomes but shortens the bounded gust. */
  reducedGustSeconds: 1.2,
  cooldown: 3,
  /** A fanned campfire throws one ember toward nearby intact fuel. */
  emberRadius: 4.5,
  emberChance: 1,
  emberCatchDelaySeconds: 0.12,
  /** Keep thrown embers inside the downwind cone. */
  emberHalfAngle: 50 * Math.PI / 180,
} as const

/** Outward from the island centre through the cast point: weather passing over. */
export function gustDirection(x: number, z: number): { x: number; z: number } {
  const length = Math.hypot(x, z)
  if (length < 1e-6) return { x: 1, z: 0 }
  return { x: x / length, z: z / length }
}

function gustLeaves(ctx: CastCtx, wave: GustWave, reduced: boolean) {
  const rng = new RNG(Math.imul(Math.round(ctx.x * 100), 21943) ^ Math.round(ctx.z * 100))
  const geometry = wobble(new THREE.SphereGeometry(1, 10, 6), rng, 0.08)
  const vertices = geometry.attributes.position!
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i)
    vertices.setXYZ(i, x, vertices.getY(i) * 0.17 + x * x * 0.2, vertices.getZ(i) * (0.7 - x * 0.2))
  }
  geometry.computeVertexNormals()
  const count = reduced ? 12 : ctx.lowFx ? 22 : 42
  const mesh = new THREE.InstancedMesh(geometry, clayMaterial(PALETTE.unmodulated), count)
  mesh.name = 'wind-leaves'
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  ctx.island.group.add(mesh)

  const { x: dirX, z: dirZ } = wave.direction
  const pose = new THREE.Object3D()
  const greens = [PALETTE.leafA, PALETTE.leafB, PALETTE.grassSun].map(color => new THREE.Color(color))
  const petals = [PALETTE.wildflower, PALETTE.smockC].map(color => new THREE.Color(color))
  const leaves = Array.from({ length: count }, (_, i) => {
    const petal = i % 5 === 0
    mesh.setColorAt(i, petal ? petals[i % petals.length]! : rng.pick(greens))
    const birth = i < 9 ? 0 : rng.range(0, 1.28)
    const along = (reduced ? rng.range(-2.4, 2.4) : wave.frontAt(birth)) + rng.range(-1.1, 1.1)
    const cross = rng.range(-4.1, 4.1)
    const x = ctx.x + dirX * along - dirZ * cross
    const z = ctx.z + dirZ * along + dirX * cross
    const distance = rng.range(4.5, 8.5)
    return {
      x, z, distance, birth,
      y: ctx.island.sampleHeight(x, z),
      endY: ctx.island.sampleHeight(x + dirX * distance, z + dirZ * distance),
      life: rng.range(0.8, 1.45),
      lift: rng.range(0.55, 1.85),
      size: petal ? rng.range(0.12, 0.19) : rng.range(0.17, 0.29),
      width: petal ? 1.1 : rng.range(0.48, 0.95),
      phase: rng.range(0, Math.PI * 2),
      spin: rng.range(5, 12),
    }
  })

  const place = (elapsed: number): void => {
    for (let i = 0; i < leaves.length; i++) {
      const leaf = leaves[i]!
      const age = elapsed - leaf.birth
      const progress = reduced ? 0 : THREE.MathUtils.clamp(age / leaf.life, 0, 1)
      const arc = Math.sin(Math.PI * progress)
      const drift = leaf.distance * progress * (2 - progress)
      const flutter = Math.sin(leaf.phase + progress * 16) * arc * 0.56
      const x = leaf.x + dirX * drift - dirZ * flutter
      const z = leaf.z + dirZ * drift + dirX * flutter
      const driftOff = THREE.MathUtils.clamp((ISLAND_RADIUS + 1 - Math.hypot(x, z)) / 1.4, 0, 1)
      const grow = reduced ? 1 : THREE.MathUtils.clamp(age * 8 + 0.25, 0, 1)
      const settle = 1 - THREE.MathUtils.smoothstep(progress, 0.77, 1)
      const size = leaf.size * grow * settle * driftOff
      const height = reduced ? leaf.lift * 0.45 : arc ** 0.72 * leaf.lift
      pose.position.set(x, THREE.MathUtils.lerp(leaf.y, leaf.endY, progress) + 0.12 + height, z)
      pose.rotation.set(leaf.phase + progress * leaf.spin, leaf.phase + progress * 4, progress * 7)
      pose.scale.set(size, size, size * leaf.width)
      pose.updateMatrix()
      mesh.setMatrixAt(i, pose.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  }
  return { mesh, place }
}

type AtArrival = (position: { x: number; z: number }, act: () => void, delay?: number) => void

function stageGustFire(ctx: CastCtx, wave: GustWave, atArrival: AtArrival, reduced: boolean, y0: number): void {
  const { world } = ctx
  const campfire = world.campfire
  const inGust = ({ x, z }: { x: number; z: number }): boolean => wave.arrivalAt(x, z) !== null
  // Only fires already present when the gust starts can throw an ember.
  const sources = [
    ...(campfire.lit && inGust(campfire) ? [campfire] : []),
    ...world.trees.filter(tree => tree.burning && inGust(tree)),
    ...world.huts.filter(hut => hut.burning && inGust(hut)),
  ]
  const emberArgs = [ctx.rng, WIND.emberChance, WIND.emberRadius, wave.direction, WIND.emberHalfAngle] as const
  const reserved = new Set<Tree | Hut>()
  for (const source of sources) {
    // Reserve fuel in source order so a later ember still picks its own target.
    const target = reduced ? null : world.emberTarget(source, ...emberArgs, reserved)
    if (target) reserved.add(target)

    atArrival(source, () => {
      if (source.kind === 'campfire') {
        if (world.campfire !== source || !source.lit) return
        applyInteractions(resolveInteraction('wind', 'campfire'), ctx, y0)
      } else {
        const members = source.kind === 'tree' ? world.trees : world.huts
        if (!source.burning || !members.some(member => member === source)) return
        source.flare(2, 3)
      }
      if (reduced) world.emberIgnite(source, ...emberArgs)
      else if (target) atArrival(target, () => { world.igniteEmber(target) }, WIND.emberCatchDelaySeconds)
    })
  }
}

export class Wind implements Power {
  readonly id = 'wind' as const
  readonly cooldown = WIND.cooldown
  private gustFrame: (() => void) | null = null

  updateVisuals(): void {
    this.gustFrame?.()
  }

  cast(ctx: CastCtx): Timeline {
    const reduced = ctx.reducedMotion()
    const gustSeconds = reduced ? WIND.reducedGustSeconds : WIND.gustSeconds
    const direction = gustDirection(ctx.x, ctx.z)
    const wave = new GustWave(ctx.x, ctx.z, direction, WIND.radius, gustSeconds)
    const leaves = gustLeaves(ctx, wave, reduced)
    const y0 = ctx.island.sampleHeight(ctx.x, ctx.z)
    const gustEnd = WIND.anticipationSeconds + gustSeconds

    const timeline = new Timeline()
    const atArrival: AtArrival = (position, act, delay = 0) => {
      if (reduced) act()
      else timeline.at(WIND.anticipationSeconds + wave.frontArrivalAt(position.x, position.z) + delay, act)
    }
    if (reduced) {
      timeline.at(WIND.anticipationSeconds + WIND.fruitDropDelaySeconds, () => {
        if (ctx.world.dropFruitNear(ctx.x, ctx.z, WIND.radius, ctx.rng, ctx.lowFx) > 0) {
          ctx.bus.emit({ type: 'fruit:windfall' })
        }
      })
    }

    return timeline
      .at(0, () => {
        ctx.bus.emit({ type: 'power:anticipate', power: this.id, x: ctx.x, z: ctx.z })
      })
      .at(WIND.anticipationSeconds, () => {
        const impact = impactContext(ctx)
        leaves.place(0)
        leaves.mesh.visible = true
        if (!reduced) {
          const ground = ctx.island.swayGroundCover(wave)
          const flowers = ctx.world.flowerPatches.map(patch => patch.sway(wave))
          this.gustFrame = () => {
            const elapsed = Math.min(gustSeconds, timeline.elapsed - WIND.anticipationSeconds)
            leaves.place(elapsed)
            ground(elapsed)
            for (const sway of flowers) sway(elapsed)
          }
          for (const tree of ctx.world.trees) {
            const arrival = wave.arrivalAt(tree.x, tree.z)
            if (arrival === null) continue
            tree.sway(direction.x, direction.z, wave.bendSeconds, arrival)
            atArrival(tree, () => {
              if (ctx.world.dropFruitFrom(tree, ctx.rng, ctx.lowFx)) {
                ctx.bus.emit({ type: 'fruit:windfall' })
              }
            }, WIND.fruitDropDelaySeconds)
          }
        }
        const { world } = ctx
        const directlyTargetedVillager = impact.kind === 'villager' ? world.villagerAt(ctx.x, ctx.z, 1.2) : null
        const tumbleFrom = { x: ctx.x - direction.x * 2, z: ctx.z - direction.z * 2 }
        for (const villager of world.villagers) {
          if (villager === directlyTargetedVillager || wave.arrivalAt(villager.x, villager.z) === null) continue
          atArrival(villager, () => {
            if (world.villagers.includes(villager)) villager.tumble(tumbleFrom)
          })
        }

        stageGustFire(impact, wave, atArrival, reduced, y0)
        const tree = impact.kind === 'tree' ? world.treeAt(ctx.x, ctx.z) : null
        const hut = impact.kind === 'hut'
          ? world.huts.find(candidate => Math.hypot(candidate.x - ctx.x, candidate.z - ctx.z) <= 1.6)
          : undefined
        const target = directlyTargetedVillager ?? tree ?? hut ?? (impact.kind === 'campfire' ? world.campfire : ctx)

        atArrival(target, () => {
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
            type: 'power:impact', power: this.id, target: impact.kind, x: ctx.x, z: ctx.z,
          })
          if (directlyTargetedVillager && world.villagers.includes(directlyTargetedVillager)) {
            directlyTargetedVillager.tumble(tumbleFrom)
          }
          if (hut && world.huts.includes(hut)) {
            applyInteractions(resolveInteraction(this.id, 'hut'), impact, y0)
          }
        })
      })
      .at(gustEnd, () => {
        this.gustFrame?.()
        this.gustFrame = null
        leaves.mesh.removeFromParent()
        leaves.mesh.dispose()
        leaves.mesh.geometry.dispose()
        leaves.mesh.material.dispose()
      })
  }
}
