import * as THREE from 'three'

export function gustBend(progress: number): number {
  if (progress <= 0 || progress >= 1) return 0
  if (progress < 0.68) return Math.sin(Math.PI * progress / 0.68) * (1.18 - progress * 0.38)
  return -0.2 * Math.sin(Math.PI * (progress - 0.68) / 0.32) ** 2
}

export class GustWave {
  readonly bendSeconds: number
  private readonly travelSeconds: number

  constructor(
    readonly x: number,
    readonly z: number,
    readonly direction: { x: number; z: number },
    readonly radius: number,
    seconds: number,
  ) {
    this.travelSeconds = seconds * 0.64
    this.bendSeconds = seconds - this.travelSeconds
  }

  frontAt(seconds: number): number {
    return this.radius * (2 * Math.min(1, seconds / this.travelSeconds) - 1)
  }

  arrivalAt(x: number, z: number): number | null {
    const dx = x - this.x
    const dz = z - this.z
    if (dx * dx + dz * dz > this.radius * this.radius) return null
    return this.frontArrivalAt(x, z)
  }

  /** Embers can carry the front's timing past the radius of the ground effects. */
  frontArrivalAt(x: number, z: number): number {
    const along = (x - this.x) * this.direction.x + (z - this.z) * this.direction.z
    return (along / this.radius + 1) * 0.5 * this.travelSeconds
  }
}

/** Keep planted poses current even when a crater is dug during a gust. */
export class GustFoliage {
  private readonly planted: Float32Array
  private readonly pose = new THREE.Matrix4()
  private readonly tilt = new THREE.Matrix4()

  constructor(private readonly mesh: THREE.InstancedMesh, private readonly pivotDepth = 0) {
    this.planted = new Float32Array(mesh.instanceMatrix.array)
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  }

  savePlantedPoses(): void {
    this.planted.set(this.mesh.instanceMatrix.array)
  }

  sway(wave: GustWave): (elapsed: number) => void {
    const stems: { index: number; arrival: number; bent: boolean }[] = []
    for (let index = 0; index < this.mesh.count; index++) {
      const offset = index * 16
      const arrival = wave.arrivalAt(this.planted[offset + 12]!, this.planted[offset + 14]!)
      if (arrival !== null) stems.push({ index, arrival, bent: false })
    }
    const axis = new THREE.Vector3(wave.direction.z, 0, -wave.direction.x)
    return (elapsed) => {
      let changed = false
      for (const stem of stems) {
        const strength = gustBend((elapsed - stem.arrival) / wave.bendSeconds)
        if (strength === 0 && !stem.bent) continue
        stem.bent = strength !== 0
        this.pose.fromArray(this.planted, stem.index * 16)
        const { elements } = this.pose
        const x = elements[12]!
        const y = elements[13]!
        const z = elements[14]!
        this.pose.setPosition(0, this.pivotDepth, 0)
        this.tilt.makeRotationAxis(axis, strength * 0.8)
        this.pose.premultiply(this.tilt)
        this.pose.setPosition(x + elements[12]!, y + elements[13]! - this.pivotDepth, z + elements[14]!)
        this.mesh.setMatrixAt(stem.index, this.pose)
        changed = true
      }
      if (changed) this.mesh.instanceMatrix.needsUpdate = true
    }
  }
}
