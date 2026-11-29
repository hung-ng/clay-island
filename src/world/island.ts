import * as THREE from 'three'
import { fbm2 } from '../core/noise'
import { RNG } from '../core/rng'
import { clayMaterial } from '../fx/clayMaterial'
import { accumulateScorch, blendChannel } from '../fx/decals'
import type { GustWave } from '../fx/gust'
import { PALETTE } from '../ui/tokens'
import { craterBowlDepthAt, craterInfluenceRadius, craterRimY, type Crater } from './craters'
import { GroundCover } from './groundCover'
import { buildIslandShell } from './islandShell'

export const ISLAND_RADIUS = 15
export const WALK_RADIUS = 12
const CRATER_CELL_SIZE = 4
const MIN_CRATER_SPACING = 1
const NO_CRATERS: readonly Crater[] = []
const craterCell = (coordinate: number): number => Math.floor(coordinate / CRATER_CELL_SIZE)

export function islandSurfaceY(x: number, z: number): number {
  const r = Math.hypot(x, z)
  if (r >= ISLAND_RADIUS) return 0
  const t = r / ISLAND_RADIUS
  const dome = (1 - t * t) * 2.0
  const bumps = fbm2(x * 0.14 + 7, z * 0.14 + 3) * 0.9 * (1 - t * 0.6)
  return dome + bumps
}

const GRASS_A = new THREE.Color(PALETTE.grassDark)
const GRASS_B = new THREE.Color(PALETTE.grassLight)
const GRASS_DEEP = new THREE.Color(PALETTE.grassDeep)
const GRASS_SUN = new THREE.Color(PALETTE.grassSun)
const DIRT = new THREE.Color(PALETTE.dirt)
const SCORCH = new THREE.Color(PALETTE.scorch)

/**
 * Mottled meadow: broad light/dark patches, finer sunlit flecks, and a faint
 * deepening toward the rim where the grass lip rolls over.
 */
export function grassColor(x: number, z: number): THREE.Color {
  const r = Math.hypot(x, z)
  const patch = (fbm2(x * 0.3, z * 0.3) + 1) / 2
  const fleck = fbm2(x * 1.1 + 40, z * 1.1 - 12, 2)
  const meadow = fbm2(x * 0.11 + 16, z * 0.11 - 32, 2)
  const deepPatch = THREE.MathUtils.smoothstep(meadow, -0.18, 0.25)
  const c = GRASS_A.clone().lerp(GRASS_B, patch).lerp(GRASS_DEEP, deepPatch * 0.68)
  if (fleck > 0.12) c.lerp(GRASS_SUN, Math.min(1, (fleck - 0.12) * 2.2) * 0.55)
  if (fleck < -0.18) c.lerp(GRASS_DEEP, Math.min(1, (-0.18 - fleck) * 2.5) * 0.6)
  const rim = Math.min(1, Math.max(0, (r - (ISLAND_RADIUS - 3.5)) / 3.5))
  return c.lerp(GRASS_DEEP, rim * rim * 0.18)
}

export class Island {
  group = new THREE.Group()
  topMesh: THREE.Mesh
  private readonly craterList: Crater[] = []
  private readonly craterCells = new Map<number, Map<number, Crater[]>>()
  private readonly cover: GroundCover
  /** Per-vertex scorch amount 0..1, painted in Task 10, mixed into vertex colors. */
  private scorchAmt: Float32Array
  private baseColors: Float32Array
  private rings = 40
  private segs = 80

  constructor(rng: RNG, lowFx = false, reducedMotion: () => boolean = () => false) {
    // --- top: radial grid displaced by islandSurfaceY, vertex-colored grass
    const { rings, segs } = this
    const positions: number[] = [], colors: number[] = [], index: number[] = []
    for (let i = 0; i <= rings; i++) {
      const r = (i / rings) * ISLAND_RADIUS
      for (let j = 0; j <= segs; j++) {
        const a = (j / segs) * Math.PI * 2
        const x = Math.cos(a) * r, z = Math.sin(a) * r
        positions.push(x, islandSurfaceY(x, z), z)
        const c = grassColor(x, z)
        colors.push(c.r, c.g, c.b)
      }
    }
    for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
      const a = i * (segs + 1) + j, b = a + segs + 1
      index.push(a, a + 1, b, b, a + 1, b + 1)
    }
    const topGeo = new THREE.BufferGeometry()
    topGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    topGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    topGeo.setIndex(index)
    topGeo.computeVertexNormals()
    // White base so the per-vertex grass colors come through unmodulated.
    const topMat = clayMaterial(PALETTE.unmodulated); topMat.vertexColors = true
    this.topMesh = new THREE.Mesh(topGeo, topMat)
    this.topMesh.receiveShadow = true
    this.group.add(this.topMesh)

    this.baseColors = Float32Array.from(colors)
    this.scorchAmt = new Float32Array(positions.length / 3)

    this.group.add(buildIslandShell({
      radius: ISLAND_RADIUS,
      surfaceY: islandSurfaceY,
      grassColor,
      rng,
      lowFx,
      reducedMotion,
    }))
    this.cover = new GroundCover({
      radius: ISLAND_RADIUS,
      sampleHeight: (x, z) => this.sampleHeight(x, z),
      rng: new RNG(rng.int(1, 1_000_000)),
      lowFx,
    })
    this.group.add(this.cover.group)
  }

  /** The one true ground height. Everything that stands on the island calls this. */
  sampleHeight(x: number, z: number): number {
    if (this.craterList.length === 0) return islandSurfaceY(x, z)
    const craters = this.cratersNear(x, z)
    return craterRimY(x, z, craters, islandSurfaceY) - craterBowlDepthAt(x, z, craters)
  }

  sampleRimHeight(x: number, z: number): number {
    return craterRimY(x, z, this.cratersNear(x, z), islandSurfaceY)
  }

  get craters(): readonly Crater[] { return this.craterList }

  swayGroundCover(wave: GustWave): (elapsed: number) => void {
    return this.cover.sway(wave)
  }

  addCrater(crater: Crater): boolean {
    if (this.cratersNear(crater.x, crater.z).some(existing => (
      existing.radius === crater.radius && existing.depth >= crater.depth
      && Math.hypot(existing.x - crater.x, existing.z - crater.z) < MIN_CRATER_SPACING
    ))) return false

    this.craterList.push(crater)
    const reach = craterInfluenceRadius(crater)
    for (let x = craterCell(crater.x - reach); x <= craterCell(crater.x + reach); x++) {
      let column = this.craterCells.get(x)
      if (!column) {
        column = new Map()
        this.craterCells.set(x, column)
      }
      for (let z = craterCell(crater.z - reach); z <= craterCell(crater.z + reach); z++) {
        const cell = column.get(z)
        if (cell) cell.push(crater)
        else column.set(z, [crater])
      }
    }
    const geometry = this.topMesh.geometry
    const positions = geometry.getAttribute('position')
    const colors = geometry.getAttribute('color')
    const ringStep = ISLAND_RADIUS / this.rings

    const influenceRadius = craterInfluenceRadius(crater)
    this.forEachVertexNear(crater.x, crater.z, influenceRadius + ringStep, (index, x, z, distance) => {
      positions.setY(index, this.sampleHeight(x, z))
      if (distance >= crater.radius || crater.radius <= 0) return

      const exposed = 1 - distance / crater.radius
      const colorIndex = index * 3
      this.baseColors[colorIndex] = blendChannel(this.baseColors[colorIndex]!, DIRT.r, exposed)
      this.baseColors[colorIndex + 1] = blendChannel(this.baseColors[colorIndex + 1]!, DIRT.g, exposed)
      this.baseColors[colorIndex + 2] = blendChannel(this.baseColors[colorIndex + 2]!, DIRT.b, exposed)
      this.writeVisibleColor(colors, index)
    })

    positions.needsUpdate = true
    colors.needsUpdate = true
    geometry.computeVertexNormals()
    this.cover.reground(this.craters)
    return true
  }

  private cratersNear(x: number, z: number): readonly Crater[] {
    return this.craterCells.get(craterCell(x))?.get(craterCell(z)) ?? NO_CRATERS
  }

  scorch(x: number, z: number, radius: number): void {
    if (radius <= 0) return
    const colors = this.topMesh.geometry.getAttribute('color')
    let painted = false

    this.forEachVertexNear(x, z, radius, (index, _vx, _vz, distance) => {
      const current = this.scorchAmt[index]!
      const next = accumulateScorch(current, distance, radius)
      if (next === current) return
      this.scorchAmt[index] = next
      this.writeVisibleColor(colors, index)
      painted = true
    })

    if (painted) colors.needsUpdate = true
  }

  private forEachVertexNear(
    x: number,
    z: number,
    radius: number,
    visit: (index: number, x: number, z: number, distance: number) => void,
  ): void {
    if (radius <= 0) return
    const positions = this.topMesh.geometry.getAttribute('position')
    const ringStep = ISLAND_RADIUS / this.rings
    const centreRadius = Math.hypot(x, z)
    const firstRing = Math.max(0, Math.floor((centreRadius - radius) / ringStep))
    const lastRing = Math.min(this.rings, Math.ceil((centreRadius + radius) / ringStep))

    for (let ring = firstRing; ring <= lastRing; ring++) {
      const ringStart = ring * (this.segs + 1)
      for (let segment = 0; segment <= this.segs; segment++) {
        const index = ringStart + segment
        const vx = positions.getX(index)
        const vz = positions.getZ(index)
        const distance = Math.hypot(vx - x, vz - z)
        if (distance <= radius) visit(index, vx, vz, distance)
      }
    }
  }

  private writeVisibleColor(colors: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, index: number): void {
    const colorIndex = index * 3
    const amount = this.scorchAmt[index]!
    colors.setXYZ(
      index,
      blendChannel(this.baseColors[colorIndex]!, SCORCH.r, amount),
      blendChannel(this.baseColors[colorIndex + 1]!, SCORCH.g, amount),
      blendChannel(this.baseColors[colorIndex + 2]!, SCORCH.b, amount),
    )
  }
}
