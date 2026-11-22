import { describe, expect, it, vi } from 'vitest'
import { RNG } from '../core/rng'
import { craterOffset } from './craters'
import { Island, islandSurfaceY } from './island'

vi.mock('../fx/clayMaterial', async () => {
  const THREE = await import('three')
  return { clayMaterial: vi.fn(() => new THREE.MeshToonMaterial()) }
})

describe('Island crater mesh', () => {
  it('coalesces nearby repeat impacts without changing the height again', () => {
    const island = new Island(new RNG(1), true)
    const crater = { x: 2, z: 1, radius: 2.8, depth: 1.3 }
    expect(island.addCrater(crater)).toBe(true)
    const height = island.sampleHeight(2, 1)

    for (let i = 0; i < 60; i++) {
      expect(island.addCrater({ ...crater, x: 2 + i * 0.01 })).toBe(false)
    }
    expect(island.craters).toHaveLength(1)
    expect(island.sampleHeight(2, 1)).toBe(height)
    expect(island.addCrater({ ...crater, x: 3.2 })).toBe(true)
  })

  it('samples the same height as a full crater scan across cell boundaries', () => {
    const island = new Island(new RNG(1), true)
    for (const x of [-8.1, -4.2, 0, 4.1, 7.9]) {
      island.addCrater({ x, z: 1.1, radius: 2.8, depth: 1.3 })
    }
    for (let x = -14; x <= 14; x += 0.25) {
      const expected = islandSurfaceY(x, 0) - craterOffset(x, 0, island.craters, islandSurfaceY)
      expect(island.sampleHeight(x, 0)).toBeCloseTo(expected, 9)
    }
  })

  it('updates visible vertices across the complete ejecta lip', () => {
    const island = new Island(new RNG(1))
    const positions = island.topMesh.geometry.getAttribute('position')
    const ring = 9 // 9 * (15 / 40) = 3.375m, outside the old update radius.
    const vertex = ring * (80 + 1)
    const x = positions.getX(vertex)
    const z = positions.getZ(vertex)
    const before = positions.getY(vertex)

    island.addCrater({ x: 0, z: 0, radius: 2.8, depth: 1.3 })

    expect(positions.getY(vertex)).toBeCloseTo(island.sampleHeight(x, z), 5)
    expect(positions.getY(vertex)).toBeGreaterThan(before)
  })
})
