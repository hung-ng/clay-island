import * as THREE from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { RNG } from '../core/rng'
import { Timeline } from '../core/timeline'
import { clayMaterial } from '../fx/clayMaterial'
import { wobble } from '../fx/wobble'
import { PALETTE, TIMING } from '../ui/tokens'
import { resolveInteraction } from './matrix'
import { applyInteractions } from './outcomes'
import { impactContext, type Power, type CastCtx } from './power'
import { METEOR_FALL_SECONDS } from './timing'

const APPROACH_SECONDS = 0.27
const SPACE_HEIGHT = 100
const ENTRY_SPEED = 0.36
const TRAIL_SECONDS = 0.32
const ROCK_RADIUS = 1.28
const DUST_START_SECONDS = 1.5

type Flight = {
  start(): void
  update(elapsed: number): void
  impact(): void
  remove(): void
}

function createGrowingShadow() {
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
  mesh.rotation.x = -Math.PI / 2
  return {
    mesh,
    attach: (parent: THREE.Object3D, x: number, y: number, z: number) => {
      mesh.position.set(x, y + 0.045, z)
      mesh.scale.setScalar(0.2)
      material.opacity = 0.18
      parent.add(mesh)
    },
    update: (progress: number) => {
      mesh.scale.setScalar(THREE.MathUtils.lerp(0.2, 2.6, progress))
      material.opacity = THREE.MathUtils.lerp(0.18, 0.48, progress)
    },
    remove: () => mesh.removeFromParent(),
  }
}

function approachFromSpace(parent: THREE.Object3D, camera: THREE.PerspectiveCamera, target: THREE.Vector3) {
  camera.updateWorldMatrix(true, false)
  const viewProjection = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const landing = parent.localToWorld(target.clone())
  const clip = new THREE.Vector4(landing.x, landing.y, landing.z, 1).applyMatrix4(viewProjection)
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
  right.y = 0
  right.normalize()
  const away = new THREE.Vector3(right.z, 0, -right.x)
  const side = clip.x > 0 ? -1 : 1
  const entryX = side * (camera.aspect < 0.8 ? 0.38 : 0.44)
  const top = 0.98
  const landingY = clip.y / clip.w
  const slant = Math.tan(35 * Math.PI / 180)
  const direction = new THREE.Vector3()
  const step = new THREE.Vector4()
  const bestDirection = new THREE.Vector3()
  let bestDistance = Infinity
  let entryHeight = 0
  let depthPerHeight = 0

  // Sweep the bearing behind the target. Each choice has the same world-space
  // slant. Its intersection with the top of the view determines the diagonal.
  for (let i = 0; i <= 24; i++) {
    const bearing = THREE.MathUtils.lerp(0.18, 1.38, i / 24)
    direction.copy(right).multiplyScalar(side * Math.sin(bearing) * slant)
      .addScaledVector(away, Math.cos(bearing) * slant)
    direction.y = 1
    step.set(direction.x, direction.y, direction.z, 0).applyMatrix4(viewProjection)
    const height = (top * clip.w - clip.y) / (step.y - top * step.w)
    const depth = clip.w + step.w * height
    if (height <= 0 || height >= SPACE_HEIGHT || depth <= camera.near || depth >= camera.far) continue
    const x = (clip.x + step.x * height) / depth
    if (side * x < 0.06 || Math.abs(x) > 0.65) continue
    const distance = Math.abs(x - entryX)
    if (distance >= bestDistance) continue
    bestDistance = distance
    bestDirection.copy(direction)
    entryHeight = height
    depthPerHeight = step.w
  }

  if (bestDistance === Infinity) {
    // At close orbits a slant can miss the opposite half of the frustum.
    const projection = camera.projectionMatrix.elements
    const depth = Math.max(camera.near + 0.5, clip.w * 0.8)
    const entryY = THREE.MathUtils.clamp(landingY + 0.07, 0.89, 0.95)
    const entryZ = projection[14]! / depth - projection[10]!
    const entry = new THREE.Vector3(entryX, entryY, entryZ).unproject(camera)
    const distance = Math.min(entry.distanceTo(landing), SPACE_HEIGHT - 1)
    return {
      offset: parent.worldToLocal(entry).sub(target).divideScalar(distance),
      height: distance,
      landingDepth: clip.w,
      depthPerHeight: (depth - clip.w) / distance,
    }
  }

  return {
    offset: parent.worldToLocal(landing.add(bestDirection)).sub(target),
    height: entryHeight,
    landingDepth: clip.w,
    depthPerHeight,
  }
}

function meteorStone(rng: RNG): THREE.BufferGeometry {
  const surface = new THREE.SphereGeometry(1, 36, 26)
  surface.deleteAttribute('normal')
  surface.deleteAttribute('uv')
  // Weld the sphere seam before recomputing normals around the pits.
  const geometry = mergeVertices(surface)
  surface.dispose()

  const pits = [
    { normal: new THREE.Vector3(0.79, 0.26, 0.55).normalize(), opening: 0.927, depth: 0.20 },
    { normal: new THREE.Vector3(-0.67, 0.34, -0.67).normalize(), opening: 0.939, depth: 0.17 },
    { normal: new THREE.Vector3(0.22, 0.83, 0.52).normalize(), opening: 0.953, depth: 0.13 },
    { normal: new THREE.Vector3(0.08, -0.47, 0.88).normalize(), opening: 0.945, depth: 0.15 },
  ]

  const positions = geometry.attributes.position!
  const tint = new THREE.Float32BufferAttribute(new Float32Array(positions.count * 3), 3)
  const vertex = new THREE.Vector3()
  for (let i = 0; i < positions.count; i++) {
    vertex.fromBufferAttribute(positions, i).normalize()
    let radius = 0.98 + 0.06 * vertex.x * vertex.z + 0.033 * vertex.x - 0.032 * vertex.y * vertex.z
    let shade = 1
    for (const { normal, opening, depth } of pits) {
      const alignment = vertex.dot(normal)
      const bowl = THREE.MathUtils.smoothstep(alignment, opening, 0.993)
      const lip = Math.max(0, 1 - Math.abs(alignment - opening) / 0.025)
      radius += 0.018 * lip * lip - depth * bowl
      shade -= 0.32 * bowl
    }
    tint.setXYZ(i, shade, shade, shade)
    vertex.multiplyScalar(radius * ROCK_RADIUS)
    positions.setXYZ(i, vertex.x, vertex.y * 0.88, vertex.z * 1.03)
  }
  geometry.setAttribute('color', tint)
  return wobble(geometry, rng, 0.065)
}

function firedClay(heading: THREE.Vector3): THREE.MeshToonMaterial {
  const material = clayMaterial(new THREE.Color(PALETTE.stone).multiplyScalar(0.76))
  material.vertexColors = true
  const compileClay = material.onBeforeCompile
  const flame = new THREE.Color(PALETTE.flame)
  const ember = new THREE.Color(PALETTE.ember)
  material.onBeforeCompile = (shader, renderer) => {
    compileClay.call(material, shader, renderer)
    shader.uniforms.meteorHeading = { value: heading }
    shader.uniforms.meteorFlame = { value: flame }
    shader.uniforms.meteorEmber = { value: ember }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 meteorHeading;
uniform vec3 meteorFlame;
uniform vec3 meteorEmber;

float claySeam(vec3 clay, vec3 start, vec3 end) {
  vec3 along = end - start;
  float t = clamp(dot(clay - start, along) / dot(along, along), 0.0, 1.0);
  float width = mix(0.038, 0.084, sin(3.14159 * t));
  vec3 center = normalize(mix(start, end, t) + vec3(0.0, 0.16, 0.0) * t * (1.0 - t));
  return 1.0 - smoothstep(width * 0.44, width, distance(clay, center));
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
vec3 clay = normalize(vClayPos);
float front = smoothstep(0.13, 0.90, dot(clay, meteorHeading));
float seam = claySeam(clay, vec3(-0.29, 0.18, 0.94), vec3(0.12, 0.34, 0.93));
seam = max(seam, claySeam(clay, vec3(0.9, -0.32, -0.28), vec3(0.94, -0.15, 0.29)));
seam = max(seam, claySeam(clay, vec3(-0.7, 0.48, -0.52), vec3(-0.87, 0.2, -0.45)));
vec3 seamColor = mix(meteorFlame, meteorEmber, smoothstep(0.25, 0.95, seam));
diffuseColor.rgb = mix(diffuseColor.rgb, meteorFlame, 0.89 * front);
diffuseColor.rgb = mix(diffuseColor.rgb, seamColor, 0.92 * seam);
totalEmissiveRadiance += mix(meteorFlame * (0.22 * front), seamColor * 0.24, seam);`)
  }
  material.customProgramCacheKey = () => 'meteor-fired-clay'
  return material
}

function fireTrail(lowFx: boolean) {
  const rng = new RNG(319)
  const count = lowFx ? 9 : 11
  const geometry = wobble(new THREE.SphereGeometry(1, 10, 8), rng, 0.16)
  const appearance = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2)
  appearance.setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('puffAppearance', appearance)
  const material = clayMaterial(PALETTE.unmodulated)
  material.transparent = true
  material.depthWrite = false
  const compileClay = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    compileClay.call(material, shader, renderer)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec2 puffAppearance;
varying vec2 vPuffAppearance;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vPuffAppearance = puffAppearance;`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vPuffAppearance;`)
      .replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
diffuseColor.a *= vPuffAppearance.x;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * vPuffAppearance.y;`)
  }
  material.customProgramCacheKey = () => 'meteor-clay-puffs'
  const mesh = new THREE.InstancedMesh(geometry, material, count)
  mesh.name = 'meteor-fire-trail'
  mesh.setColorAt(0, new THREE.Color(0xffffff))
  mesh.frustumCulled = false
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)

  const vertical = new THREE.Vector3(0, 1, 0)
  const heading = new THREE.Vector3()
  const across = new THREE.Vector3()
  const up = new THREE.Vector3()
  const pose = new THREE.Object3D()
  const color = new THREE.Color()
  const ember = new THREE.Color(PALETTE.ember)
  const flame = new THREE.Color(PALETTE.flame)
  const peach = flame.clone().lerp(new THREE.Color(PALETTE.skin), 0.69)
  const smoke = new THREE.Color(PALETTE.stone)
  const puffs = Array.from({ length: count }, (_, i) => ({
    phase: 1 - (i + 0.5) / count,
    x: rng.range(-0.29, 0.29),
    y: rng.range(-0.22, 0.22),
    shape: rng.range(0.89, 1.09),
  }))

  return {
    mesh,
    attach: (parent: THREE.Object3D, travel: THREE.Vector3) => {
      heading.copy(travel)
      across.crossVectors(heading, vertical).normalize()
      up.crossVectors(across, heading)
      pose.quaternion.setFromUnitVectors(vertical, heading)
      parent.add(mesh)
    },
    update: (position: THREE.Vector3, flightTime: number, scale: number, speed: number, impactTime = 0) => {
      const cycle = flightTime / TRAIL_SECONDS
      const frame = Math.floor((flightTime + impactTime) * TIMING.fps)
      const first = Math.floor(cycle * count + 0.5) % count
      for (let i = 0; i < count; i++) {
        const puff = puffs[(first + i) % count]!
        const phase = (cycle + puff.phase) % 1
        const cool = Math.min(1, phase + impactTime / TRAIL_SECONDS)
        const lag = 0.8 * scale + (3.1 + 3.05 * speed) * phase
        pose.position.copy(position).addScaledVector(heading, -lag)
          .addScaledVector(across, puff.x * (0.5 + cool) + 0.04 * Math.sin(frame + i))
          .addScaledVector(up, puff.y)
        pose.position.y += impactTime * 0.9
        const size = (0.52 - 0.26 * cool) * puff.shape * scale ** 0.72
        pose.scale.set(size, size * (1.45 - cool * 0.45), size)
        pose.updateMatrix()
        mesh.setMatrixAt(i, pose.matrix)

        if (cool < 0.28) color.copy(ember).lerp(flame, cool / 0.28)
        else if (cool < 0.61) color.copy(flame).lerp(peach, (cool - 0.28) / 0.33)
        else color.copy(peach).lerp(smoke, (cool - 0.61) / 0.39)
        mesh.setColorAt(i, color)
        const opacity = 1 - THREE.MathUtils.smoothstep(cool, 0.51, 1)
        const glow = 0.22 * (1 - THREE.MathUtils.smoothstep(cool, 0.14, 0.55))
        appearance.setXY(i, opacity, glow)
      }
      mesh.instanceColor!.needsUpdate = true
      mesh.instanceMatrix.needsUpdate = true
      appearance.needsUpdate = true
    },
    setVisible: (visible: boolean) => { mesh.visible = visible },
    detach: () => mesh.removeFromParent(),
  }
}

function fallingMeteor(
  parent: THREE.Object3D,
  ctx: CastCtx,
  y0: number,
  camera: THREE.PerspectiveCamera,
  headingUniform: THREE.Vector3,
  material: THREE.MeshToonMaterial,
  shadow: ReturnType<typeof createGrowingShadow>,
  getTrail: () => ReturnType<typeof fireTrail>,
): Flight {
  const geometry = meteorStone(ctx.rng)
  const rock = new THREE.Mesh(geometry, material)
  rock.castShadow = !ctx.lowFx
  const group = new THREE.Group()
  group.name = 'falling-meteor'
  group.visible = false
  group.add(rock)
  parent.add(group)

  shadow.attach(parent, ctx.x, y0, ctx.z)
  const light = new THREE.PointLight(PALETTE.lamp, 0, 9)
  const to = new THREE.Vector3(ctx.x, y0, ctx.z)
  const approach = approachFromSpace(parent, camera, to)
  const heading = approach.offset.clone().normalize().negate()
  const inverseRotation = new THREE.Quaternion()
  const projectedRadius = camera.projectionMatrix.elements[5]! * ROCK_RADIUS / approach.landingDepth
  const entryScale = Math.min(0.48, 0.058 / projectedRadius)
  const leadInSpeed = Math.min(1, ENTRY_SPEED * APPROACH_SECONDS * approach.height
    / ((SPACE_HEIGHT - approach.height) * (METEOR_FALL_SECONDS - APPROACH_SECONDS)))
  let trail: ReturnType<typeof fireTrail> | undefined
  const update = (elapsed: number): void => {
    const reduced = ctx.reducedMotion()
    trail?.setVisible(!reduced)
    if (elapsed < METEOR_FALL_SECONDS) {
      const progress = THREE.MathUtils.clamp((elapsed - APPROACH_SECONDS) / (METEOR_FALL_SECONDS - APPROACH_SECONDS), 0, 1)
      const travel = progress * (ENTRY_SPEED + (1 - ENTRY_SPEED) * progress)
      let height = approach.height * (1 - travel)
      if (elapsed < APPROACH_SECONDS) {
        // Skip the distance outside the frame, then accelerate over the visible approach.
        const time = elapsed / APPROACH_SECONDS
        const leadIn = THREE.MathUtils.lerp(1 - (1 - time) ** 3, time, leadInSpeed)
        height = THREE.MathUtils.lerp(SPACE_HEIGHT, approach.height, leadIn)
      }
      group.position.copy(to).addScaledVector(approach.offset, height)
      const depth = approach.landingDepth + approach.depthPerHeight * height
      const apparentScale = THREE.MathUtils.lerp(entryScale, 1, progress ** 1.45)
      const size = apparentScale * THREE.MathUtils.clamp(depth / approach.landingDepth, 0.15, 1.4)
      group.scale.setScalar(size)
      if (!reduced) group.rotation.set(0.20 + progress * 0.64, -0.18 + progress * 1.04, 0.27 + progress * 0.36)
      headingUniform.copy(heading).applyQuaternion(inverseRotation.copy(group.quaternion).invert())
      shadow.update(travel)
      if (!reduced) trail?.update(group.position, elapsed, size, progress)
    } else {
      const afterImpact = elapsed - METEOR_FALL_SECONDS
      const strength = 1 - Math.min(1, afterImpact / 0.23)
      light.intensity = (reduced || ctx.lowFx ? 4 : 10) * strength * strength
      if (!reduced) trail?.update(to, METEOR_FALL_SECONDS, 1, 1, afterImpact)
    }
  }

  return {
    start: () => {
      group.rotation.set(0.20, -0.18, 0.27)
      if (!ctx.reducedMotion()) {
        trail = getTrail()
        trail.attach(parent, heading)
      }
      update(0)
      group.visible = true
    },
    update,
    impact: () => {
      group.removeFromParent()
      geometry.dispose()
      shadow.remove()
      light.position.copy(to)
      light.position.y += 1.1
      light.intensity = ctx.reducedMotion() || ctx.lowFx ? 4 : 10
      parent.add(light)
    },
    remove: () => {
      light.removeFromParent()
      light.dispose()
      trail?.detach()
    },
  }
}

function createDustMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: PALETTE.dirt,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
}

function dustRing(parent: THREE.Object3D, x: number, y: number, z: number, timeline: Timeline): () => void {
  const geometry = new THREE.RingGeometry(0.72, 1, 48)
  const material = createDustMaterial()
  const ring = new THREE.Mesh(geometry, material)
  ring.name = 'meteor-dust-ring'
  // Cleanup is driven by onBeforeRender; keep the ring renderable at edge casts
  // so a culled ring cannot remain allocated forever.
  ring.frustumCulled = false
  ring.position.set(x, y + 0.12, z)
  ring.rotation.x = -Math.PI / 2
  ring.scale.setScalar(0.45)
  parent.add(ring)

  const remove = (): void => {
    if (!ring.parent) return
    ring.removeFromParent()
    geometry.dispose()
    material.dispose()
  }
  ring.onBeforeRender = () => {
    const progress = Math.min(1, (timeline.elapsed - DUST_START_SECONDS) / 0.85)
    ring.scale.setScalar(THREE.MathUtils.lerp(0.45, 4.2, progress))
    material.opacity = (1 - progress) * 0.5
    if (progress === 1) remove()
  }
  return remove
}

export class Meteor implements Power {
  readonly id = 'meteor' as const
  readonly cooldown = 6
  private flightFrame: (() => void) | null = null
  private trail?: ReturnType<typeof fireTrail>
  private readonly heading = new THREE.Vector3()
  private readonly stoneMaterial = firedClay(this.heading)
  private readonly shadow = createGrowingShadow()
  // Retain the program when individual dust rings dispose their materials.
  private readonly dustShaderMaterial = createDustMaterial()

  constructor(private readonly camera: THREE.PerspectiveCamera) {}

  updateVisuals(): void { this.flightFrame?.() }

  warmShaders(lowFx: boolean, compile: (group: THREE.Group) => void): void {
    const group = new THREE.Group()
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([], 3))
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute([], 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute([], 3))
    const dustGeometry = new THREE.RingGeometry(0.72, 1, 3)
    // The shadow and trail may already be attached during context recovery.
    const shadow = this.shadow.mesh
    const trail = (this.trail ??= fireTrail(lowFx)).mesh
    const trailSample = new THREE.InstancedMesh(trail.geometry, trail.material, 0)
    trailSample.instanceColor = trail.instanceColor
    group.add(
      new THREE.Mesh(geometry, this.stoneMaterial),
      new THREE.Mesh(dustGeometry, this.dustShaderMaterial),
      new THREE.Mesh(shadow.geometry, shadow.material),
      trailSample,
    )
    try {
      compile(group)
    } finally {
      group.clear()
      trailSample.dispose()
      geometry.dispose()
      dustGeometry.dispose()
    }
  }

  cast(ctx: CastCtx): Timeline {
    const y0 = ctx.island.sampleHeight(ctx.x, ctx.z)
    const parent = ctx.island.group
    const rock = fallingMeteor(
      parent, ctx, y0, this.camera, this.heading, this.stoneMaterial, this.shadow,
      () => this.trail ??= fireTrail(ctx.lowFx),
    )
    const atRisk = new Set<(typeof ctx.world.villagers)[number]>()
    let removeDust: (() => void) | undefined

    const timeline = new Timeline()
    return timeline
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
      .at(0, () => {
        rock.start()
        this.flightFrame = () => rock.update(timeline.elapsed)
      })
      .at(METEOR_FALL_SECONDS, () => {
        const impact = impactContext(ctx)
        rock.impact()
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
      .at(METEOR_FALL_SECONDS + TRAIL_SECONDS, () => {
        this.flightFrame = null
        rock.remove()
      })
      .at(1.3, () => ctx.world.igniteNear(ctx.x, ctx.z, 3.2, ctx.rng, 0.6))
      .at(DUST_START_SECONDS, () => { removeDust = dustRing(parent, ctx.x, y0, ctx.z, timeline) })
      .at(4.2, () => removeDust?.())
  }
}
