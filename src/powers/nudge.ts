import * as THREE from 'three'
import { RNG } from '../core/rng'
import { Timeline } from '../core/timeline'
import { PALETTE } from '../ui/tokens'
import type { SuggestionKind } from '../villagers/fsm'
import { ISLAND_RADIUS } from '../world/island'
import { MAX_HUTS } from '../world/world'
import { resolveInteraction } from './matrix'
import { applyInteractions } from './outcomes'
import { impactContext, type Power, type CastCtx } from './power'

type Ripple = {
  start(): void
  update(): void
  press(target: THREE.Object3D): void
  remove(): void
}

export type GroundNudgeCtx = {
  needsFire: boolean
  living: number
  capacity: number
  huts: number
  buildable: boolean
  /** A founded site nobody has finished yet. One at a time. */
  pendingSite: boolean
  /** Normal trees without fruit, available to chop. */
  treesNear: number
  /** Normal trees carrying fruit, available to harvest. */
  fruitTreesNear: number
  pondNear: boolean
  stockedPondNear: boolean
  rng: RNG
}

/**
 * Ground-nudge means one thing — *tend to this spot* — and both the village's
 * needs and the ground itself decide the outcome.
 *
 * This is a weighted roll, not a ladder. A ladder made `build` the deterministic
 * winner: capacity is 2 x built huts, so a starting village is already "full",
 * and every nudge founded a hut until the cap. Rolling keeps the growth valve
 * meaningful while letting the place speak — nudge a stand of trees and they
 * are likely to chop, nudge the shore and they are likely to fish.
 */
export function groundNudge(ctx: GroundNudgeCtx): SuggestionKind {
  // Unbuildable ground carries no meaning beyond "stand here".
  if (!ctx.buildable) return 'gather'
  // No fire is an emergency, not a preference. It skips the roll.
  if (ctx.needsFire) return 'makeFire'

  const options: { kind: SuggestionKind; weight: number }[] = [
    { kind: 'gather', weight: 2 },
  ]
  // The growth valve: a new home only when the old ones are full, the cap has
  // room, and no founded site is already standing empty.
  const pressed = ctx.living >= ctx.capacity
    && ctx.huts < MAX_HUTS
    && !ctx.pendingSite
  if (pressed) options.push({ kind: 'build', weight: 5 })
  if (ctx.fruitTreesNear > 0) {
    options.push({ kind: 'harvest', weight: Math.min(3, ctx.fruitTreesNear) + 1 })
  }
  if (ctx.treesNear > 0) {
    options.push({ kind: 'chop', weight: Math.min(3, ctx.treesNear) + 1 })
  }
  if (ctx.stockedPondNear) {
    options.push({ kind: 'fish', weight: 3 })
  } else if (ctx.pondNear) {
    options.push({ kind: 'drink', weight: 3 })
  }

  const total = options.reduce((sum, option) => sum + option.weight, 0)
  let roll = ctx.rng.next() * total
  for (const option of options) {
    roll -= option.weight
    if (roll < 0) return option.kind
  }
  return 'gather'
}

function targetObject(ctx: CastCtx): THREE.Object3D | undefined {
  if (ctx.kind === 'villager') return ctx.world.villagerAt(ctx.x, ctx.z)?.group
  if (ctx.kind === 'tree') return ctx.world.treeAt(ctx.x, ctx.z)?.group
  if (ctx.kind === 'pond') return ctx.world.pondAt(ctx.x, ctx.z)?.group
  if (ctx.kind === 'campfire') return ctx.world.campfire.group
  if (ctx.kind === 'hut') return ctx.world.objectsNear(ctx.x, ctx.z, 1.6)
    .find(object => object.kind === 'hut')?.group
  return undefined
}

function createRippleMaterial(color: THREE.ColorRepresentation): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
}

function pokeRipple(ctx: CastCtx): Ripple {
  const segments = 64
  const widths = [-0.17, -0.10, 0.10, 0.17]
  const geometry = new THREE.BufferGeometry()
  const positions = new THREE.BufferAttribute(new Float32Array(segments * widths.length * 3), 3)
  geometry.setAttribute('position', positions)
  const indices: number[] = []
  for (let band = 0; band < widths.length - 1; band++) {
    const start = indices.length
    for (let i = 0; i < segments; i++) {
      const a = i * widths.length + band
      const b = ((i + 1) % segments) * widths.length + band
      indices.push(a, b, a + 1, b, b + 1, a + 1)
    }
    geometry.addGroup(start, indices.length - start, band === 1 ? 0 : 1)
  }
  geometry.setIndex(indices)

  const materials = [PALETTE.cloud, PALETTE.lipShadow].map(createRippleMaterial)
  const ring = new THREE.Mesh(geometry, materials)
  ring.name = 'nudge-poke-ripple'
  ring.frustumCulled = false
  ring.visible = false
  ctx.island.group.add(ring)

  let startedAt = 0
  let pressedAt = 0
  let target: THREE.Object3D | null = null
  const baseScale = new THREE.Vector3()
  const pressedScale = new THREE.Vector3()
  const restoreTarget = (): void => {
    if (target?.scale.equals(pressedScale)) target.scale.copy(baseScale)
    target = null
  }

  const placeRing = (radius: number): void => {
    for (let i = 0; i < segments; i++) {
      const angle = i * Math.PI * 2 / segments
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      for (let band = 0; band < widths.length; band++) {
        let x = ctx.x + cos * (radius + widths[band]!)
        let z = ctx.z + sin * (radius + widths[band]!)
        const edge = Math.max(1, Math.hypot(x, z) / (ISLAND_RADIUS - 0.05))
        x /= edge
        z /= edge
        const ground = ctx.island.sampleHeight(x, z)
        const water = ctx.world.pondAt(x, z)?.group.position.y ?? ground
        positions.setXYZ(i * widths.length + band, x, Math.max(ground, water) + 0.075, z)
      }
    }
    positions.needsUpdate = true
  }

  let staticRing = false
  return {
    start: () => {
      startedAt = performance.now()
      ring.visible = true
    },
    update: () => {
      if (ctx.reducedMotion()) {
        if (!staticRing) {
          placeRing(1.35)
          for (const material of materials) material.opacity = 1
          restoreTarget()
          staticRing = true
        }
        return
      }
      staticRing = false

      const now = performance.now()
      const progress = Math.min(1, (now - startedAt) / 1050)
      placeRing(THREE.MathUtils.lerp(0.50, 2.05, 1 - (1 - progress) ** 2))
      for (const material of materials) material.opacity = Math.min(1, (1 - progress) * 1.8)
      if (!target) return
      const press = Math.min(1, (now - pressedAt) / 440)
      // The villager's spawn animation may also have changed its scale.
      if (!target.scale.equals(pressedScale)) baseScale.copy(target.scale)
      const amount = Math.sin(press * Math.PI * 2) * (1 - press) * 0.29
      pressedScale.set(
        baseScale.x * (1 + amount * 0.48),
        baseScale.y * (1 - amount),
        baseScale.z * (1 + amount * 0.48),
      )
      target.scale.copy(pressedScale)
      if (press === 1) restoreTarget()
    },
    press: object => {
      target = object
      pressedAt = performance.now()
      baseScale.copy(object.scale)
      pressedScale.copy(object.scale)
    },
    remove: () => {
      restoreTarget()
      ctx.island.group.remove(ring)
      geometry.dispose()
      for (const material of materials) material.dispose()
    },
  }
}

export class Nudge implements Power {
  readonly id = 'nudge' as const
  readonly cooldown = 2
  private ripple: Ripple | null = null
  private readonly rippleShaderMaterial = createRippleMaterial(PALETTE.cloud)

  warmShaders(compile: (object: THREE.Object3D) => void): void {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([], 3))
    try {
      compile(new THREE.Mesh(geometry, this.rippleShaderMaterial))
    } finally {
      geometry.dispose()
    }
  }

  updateVisuals(): void { this.ripple?.update() }

  cast(ctx: CastCtx): Timeline {
    const y0 = ctx.island.sampleHeight(ctx.x, ctx.z)
    const ripple = pokeRipple(ctx)

    return new Timeline()
      .at(0, () => {
        ctx.bus.emit({ type: 'power:anticipate', power: this.id, x: ctx.x, z: ctx.z })
        ripple.start()
        this.ripple = ripple
      })
      .at(0.25, () => {
        const impact = impactContext(ctx)
        const target = ctx.reducedMotion() ? undefined : targetObject(impact)
        if (target) ripple.press(target)
        applyInteractions(resolveInteraction(this.id, impact.kind), impact, y0)
        ctx.bus.emit({
          type: 'power:impact', power: this.id, target: impact.kind, x: ctx.x, z: ctx.z,
        })
      })
      .at(1.2, () => {
        this.ripple = null
        ripple.remove()
      })
  }
}
