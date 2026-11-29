import * as THREE from 'three'
import { RNG } from '../core/rng'
import { PALETTE } from '../ui/tokens'
import { clayMaterial } from './clayMaterial'
import { wobble } from './wobble'

export type BurstOptions = {
  x: number
  y: number
  z: number
  n: number
  color: THREE.ColorRepresentation
  speed: number
  gravity: number
  size?: number
  life: number
  shape?: 'fountain' | 'sphere' | 'ring'
}

export type ParticlePoolOptions = {
  /**
   * Render the pool unlit at this brightness multiple. Above 1 the particles
   * glow through the bloom pass: sparks, embers, fireworks.
   */
  glow?: number
  /** Radius of one particle at size 1. */
  radius?: number
}

export class ParticleBurst {
  readonly mesh: THREE.InstancedMesh
  private rng: RNG
  private readonly seed: number
  private readonly dummy = new THREE.Object3D()
  private readonly position: Float32Array
  private readonly velocity: Float32Array
  private readonly rotation: Float32Array
  private readonly spin: Float32Array
  private readonly age: Float32Array
  private readonly lifetime: Float32Array
  private readonly gravity: Float32Array
  private readonly size: Float32Array
  private cursor = 0
  private disposed = false

  constructor(
    parent: THREE.Object3D,
    private readonly max = 400,
    seed = 83,
    options: ParticlePoolOptions = {},
  ) {
    this.seed = seed
    this.rng = new RNG(seed)
    const radius = options.radius ?? 0.1
    const geometry = wobble(new THREE.IcosahedronGeometry(radius, 0), this.rng, radius * 0.35)
    const material = options.glow
      ? new THREE.MeshBasicMaterial({ color: new THREE.Color(PALETTE.unmodulated).multiplyScalar(options.glow) })
      : clayMaterial(PALETTE.unmodulated)
    this.mesh = new THREE.InstancedMesh(geometry, material, max)
    // Initialize instance colors before the first draw so the first burst can
    // use the program that the renderer has already linked for the pool.
    if (max > 0) this.mesh.setColorAt(0, new THREE.Color(0xffffff))
    this.mesh.count = 0
    this.mesh.name = 'clay-particle-pool'
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.frustumCulled = false

    this.position = new Float32Array(max * 3)
    this.velocity = new Float32Array(max * 3)
    this.rotation = new Float32Array(max * 3)
    this.spin = new Float32Array(max * 3)
    this.age = new Float32Array(max)
    this.lifetime = new Float32Array(max)
    this.gravity = new Float32Array(max)
    this.size = new Float32Array(max)

    this.dummy.scale.setScalar(0)
    this.dummy.updateMatrix()
    for (let i = 0; i < max; i++) this.mesh.setMatrixAt(i, this.dummy.matrix)
    this.mesh.instanceMatrix.needsUpdate = true
    parent.add(this.mesh)
  }

  get activeCount(): number {
    let count = 0
    for (const life of this.lifetime) if (life > 0) count++
    return count
  }

  burst(options: BurstOptions): void {
    if (this.disposed || options.n <= 0 || options.life <= 0) return
    const color = new THREE.Color(options.color)
    const baseSize = options.size ?? 1
    let spawned = 0
    let scanned = 0
    let index = this.cursor

    while (spawned < options.n && scanned < this.max) {
      if (this.lifetime[index]! <= 0) {
        this.spawn(index, options, baseSize)
        this.mesh.setColorAt(index, color)
        this.mesh.count = Math.max(this.mesh.count, index + 1)
        spawned++
        this.cursor = (index + 1) % this.max
      }
      index = (index + 1) % this.max
      scanned++
    }

    if (spawned > 0) {
      this.mesh.instanceMatrix.needsUpdate = true
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
    }
  }

  update(dt: number): void {
    if (this.disposed || this.mesh.count === 0) return
    let count = 0
    for (let i = 0; i < this.mesh.count; i++) {
      const life = this.lifetime[i]!
      if (life <= 0) continue
      this.age[i] = this.age[i]! + dt
      if (this.age[i]! >= life) {
        this.lifetime[i] = 0
        this.writeMatrix(i, 0)
        continue
      }

      const offset = i * 3
      this.velocity[offset + 1] = this.velocity[offset + 1]! - this.gravity[i]! * dt
      this.position[offset] = this.position[offset]! + this.velocity[offset]! * dt
      this.position[offset + 1] = this.position[offset + 1]! + this.velocity[offset + 1]! * dt
      this.position[offset + 2] = this.position[offset + 2]! + this.velocity[offset + 2]! * dt
      this.rotation[offset] = this.rotation[offset]! + this.spin[offset]! * dt
      this.rotation[offset + 1] = this.rotation[offset + 1]! + this.spin[offset + 1]! * dt
      this.rotation[offset + 2] = this.rotation[offset + 2]! + this.spin[offset + 2]! * dt

      const remaining = 1 - this.age[i]! / life
      this.writeMatrix(i, this.size[i]! * remaining)
      count = i + 1
    }
    this.mesh.count = count
    this.mesh.instanceMatrix.needsUpdate = true
  }

  clear(): void {
    if (this.disposed) return
    this.rng = new RNG(this.seed)
    this.cursor = 0
    this.mesh.count = 0
    this.age.fill(0)
    this.lifetime.fill(0)
    this.dummy.scale.setScalar(0)
    this.dummy.updateMatrix()
    for (let index = 0; index < this.max; index++) {
      this.mesh.setMatrixAt(index, this.dummy.matrix)
    }
    this.mesh.instanceMatrix.needsUpdate = true
  }

  dispose(): void {
    if (this.disposed) return
    this.clear()
    this.disposed = true
    this.mesh.removeFromParent()
    this.mesh.dispose()
    this.mesh.geometry.dispose()
    const materials = Array.isArray(this.mesh.material) ? this.mesh.material : [this.mesh.material]
    for (const material of materials) material.dispose()
  }

  private spawn(index: number, options: BurstOptions, baseSize: number): void {
    const offset = index * 3
    const horizontalSpread = options.shape === 'ring' ? 0.025 : 0.12
    const verticalSpread = options.shape === 'ring' ? 0.04 : 0.16
    this.position[offset] = options.x + this.rng.range(-horizontalSpread, horizontalSpread) * baseSize
    this.position[offset + 1] = options.y + this.rng.range(0, verticalSpread) * baseSize
    this.position[offset + 2] = options.z + this.rng.range(-horizontalSpread, horizontalSpread) * baseSize
    if (options.shape === 'ring') {
      const angle = this.rng.range(0, Math.PI * 2)
      const speed = options.speed * this.rng.range(0.82, 1.08)
      this.velocity[offset] = Math.cos(angle) * speed
      this.velocity[offset + 1] = options.speed * this.rng.range(-0.08, 0.14)
      this.velocity[offset + 2] = Math.sin(angle) * speed
    } else if (options.shape === 'sphere') {
      const azimuth = this.rng.range(0, Math.PI * 2)
      const vertical = this.rng.range(-1, 1)
      const horizontal = Math.sqrt(1 - vertical * vertical)
      const speed = options.speed * this.rng.range(0.72, 1.08)
      this.velocity[offset] = Math.cos(azimuth) * horizontal * speed
      this.velocity[offset + 1] = vertical * speed
      this.velocity[offset + 2] = Math.sin(azimuth) * horizontal * speed
    } else {
      const angle = this.rng.range(0, Math.PI * 2)
      const horizontalSpeed = options.speed * this.rng.range(0.25, 0.8)
      this.velocity[offset] = Math.cos(angle) * horizontalSpeed
      this.velocity[offset + 1] = options.speed * this.rng.range(0.55, 1.1)
      this.velocity[offset + 2] = Math.sin(angle) * horizontalSpeed
    }
    this.rotation[offset] = this.rng.range(0, Math.PI * 2)
    this.rotation[offset + 1] = this.rng.range(0, Math.PI * 2)
    this.rotation[offset + 2] = this.rng.range(0, Math.PI * 2)
    this.spin[offset] = this.rng.range(-8, 8)
    this.spin[offset + 1] = this.rng.range(-8, 8)
    this.spin[offset + 2] = this.rng.range(-8, 8)
    this.age[index] = 0
    this.lifetime[index] = options.life * this.rng.range(0.8, 1.2)
    this.gravity[index] = options.gravity
    this.size[index] = baseSize * this.rng.range(0.65, 1.4)
    this.writeMatrix(index, this.size[index]!)
  }

  private writeMatrix(index: number, scale: number): void {
    const offset = index * 3
    this.dummy.position.fromArray(this.position, offset)
    this.dummy.rotation.set(
      this.rotation[offset]!,
      this.rotation[offset + 1]!,
      this.rotation[offset + 2]!,
    )
    this.dummy.scale.setScalar(scale)
    this.dummy.updateMatrix()
    this.mesh.setMatrixAt(index, this.dummy.matrix)
  }
}
