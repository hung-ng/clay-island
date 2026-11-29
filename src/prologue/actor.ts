import * as THREE from 'three'
import { clayMaterial } from '../fx/clayMaterial'
import { PALETTE } from '../ui/tokens'
import { VillagerModel } from '../villagers/model'
import type { InitialVillagerSpec } from '../world/blueprint'
import type { ActorState } from './choreography'

function carriedProp(spec: InitialVillagerSpec, lowFx: boolean): THREE.Object3D {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.07, 0.52, 6),
    clayMaterial(PALETTE.bark),
  )
  mesh.name = `${spec.id}-carried-wood`
  mesh.position.set(0, -0.22, 0.08)
  mesh.rotation.z = Math.PI / 2
  mesh.castShadow = !lowFx
  mesh.visible = false
  return mesh
}

export class PrologueActor {
  readonly group = new THREE.Group()
  readonly model: VillagerModel
  private readonly carried: THREE.Object3D
  private disposed = false

  constructor(readonly spec: InitialVillagerSpec, lowFx: boolean) {
    this.group.name = spec.id
    this.model = new VillagerModel(spec.id, spec.visualSeed, lowFx)
    this.carried = carriedProp(spec, lowFx)
    this.model.arms[0].add(this.carried)
    this.group.add(this.model.group)
  }

  apply(state: ActorState): void {
    this.group.position.set(state.position.x, state.position.y, state.position.z)
    this.group.rotation.set(0, state.facing, 0)
    this.model.setProloguePose(state.pose, state.frame)
    this.carried.visible = state.carry !== null
  }

  settle(y: number): void {
    this.group.position.set(this.spec.x, y, this.spec.z)
    this.group.rotation.set(0, this.spec.facing, 0)
    this.model.resetPose()
    this.carried.visible = false
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.model.dispose()
  }
}
