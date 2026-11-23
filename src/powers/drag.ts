import * as THREE from 'three'
import type { PowerId, TargetKind } from '../core/events'
import { clayMaterial } from '../fx/clayMaterial'
import { PALETTE } from '../ui/tokens'
import { ISLAND_RADIUS, type Island } from '../world/island'
import type { World } from '../world/world'

type PointerArm = {
  id: PowerId
  pointerId: number
  clientX: number
  clientY: number
  button: HTMLButtonElement
  touch: boolean
}

const TAP_SLOP = 10

const TARGET_LABELS: Record<TargetKind, string> = {
  ground: 'over open ground',
  tree: 'over a tree',
  hut: 'over a hut',
  villager: 'over a villager',
  pond: 'over a pond',
  crater: 'over a crater',
  campfire: 'over the campfire',
}

function powerButton(target: EventTarget | null): HTMLButtonElement | null {
  if (!(target instanceof Element)) return null
  const button = target.closest<HTMLButtonElement>('button[data-power]')
  return !button || button.disabled ? null : button
}

export function pointInsideClientRect(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom'>,
): boolean {
  return clientX >= rect.left
    && clientX <= rect.right
    && clientY >= rect.top
    && clientY <= rect.bottom
}

export function pointerDragMode(
  clientX: number,
  clientY: number,
  originRect: Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom'> | null,
): 'cancel' | 'target' {
  return originRect && pointInsideClientRect(clientX, clientY, originRect)
    ? 'cancel'
    : 'target'
}

export function cameraRelativeOffset(
  key: string,
  forwardX: number,
  forwardZ: number,
  step = 2,
): [number, number] | null {
  const length = Math.hypot(forwardX, forwardZ)
  if (length <= Number.EPSILON) return null
  const fx = forwardX / length
  const fz = forwardZ / length
  const rx = -fz
  const rz = fx
  const clean = (value: number): number => Math.abs(value) < 1e-12 ? 0 : value

  switch (key) {
    case 'ArrowUp': return [clean(fx * step), clean(fz * step)]
    case 'ArrowDown': return [clean(-fx * step), clean(-fz * step)]
    case 'ArrowRight': return [clean(rx * step), clean(rz * step)]
    case 'ArrowLeft': return [clean(-rx * step), clean(-rz * step)]
    default: return null
  }
}

export class DragTargeting {
  private readonly raycaster = new THREE.Raycaster()
  private readonly pointer = new THREE.Vector2()
  private readonly cameraForward = new THREE.Vector3()
  private readonly reticleScreen = new THREE.Vector3()
  private readonly islandWorldRotation = new THREE.Quaternion()
  private readonly reticle: THREE.Mesh<THREE.RingGeometry, THREE.MeshToonMaterial>
  private readonly liveRegion: HTMLDivElement
  private readonly targetName: HTMLSpanElement
  private readonly instruction: HTMLSpanElement
  private activePower: PowerId | null = null
  private activePointerId: number | null = null
  private pendingPointer: PointerArm | null = null
  private touchStart: Pick<PointerEvent, 'clientX' | 'clientY'> | null = null
  private awaitingTap = false
  private keyboardMode = false
  private teaching = false
  private validTarget = false
  private targetKind: TargetKind = 'ground'
  private targetX = 0
  private targetZ = 0
  private focusOrigin: HTMLButtonElement | null = null
  private pointerOrigin: HTMLButtonElement | null = null
  private cancelPreview = false
  private previousCursor = ''

  constructor(
    private readonly dom: HTMLElement,
    private readonly camera: THREE.Camera,
    private readonly island: Island,
    private readonly world: World,
    private readonly onFire: (id: PowerId, x: number, z: number) => void,
    private readonly onActiveChange?: (active: boolean) => void,
  ) {
    const geometry = new THREE.RingGeometry(0.7, 0.94, 32)
    const material = clayMaterial(PALETTE.paper, { flat: true })
    material.side = THREE.DoubleSide
    material.depthWrite = false
    this.reticle = new THREE.Mesh(geometry, material)
    this.reticle.name = 'power-target-reticle'
    this.reticle.rotation.x = -Math.PI / 2
    this.reticle.renderOrder = 3
    this.reticle.visible = false
    this.island.group.add(this.reticle)

    this.liveRegion = document.createElement('div')
    this.liveRegion.className = 'target-readout'
    this.liveRegion.setAttribute('role', 'status')
    this.liveRegion.setAttribute('aria-live', 'polite')
    this.liveRegion.setAttribute('aria-atomic', 'true')
    this.targetName = document.createElement('span')
    this.targetName.className = 'target-name'
    this.instruction = document.createElement('span')
    this.instruction.className = 'target-instruction'
    this.liveRegion.append(this.targetName, this.instruction)
    const overlay = document.getElementById('ui') ?? document.body
    overlay.appendChild(this.liveRegion)

    document.addEventListener('pointerdown', this.capturePointerArm, true)
    addEventListener('pointermove', this.movePointer)
    addEventListener('pointerup', this.releasePointer)
    addEventListener('pointercancel', this.cancelPointer)
  }

  arm(id: PowerId): void {
    const pointerArm = this.pendingPointer?.id === id ? this.pendingPointer : null
    if (this.activePower) this.cancel(false)
    this.pendingPointer = null
    this.activePower = id
    this.focusOrigin = pointerArm?.button
      ?? document.querySelector<HTMLButtonElement>(`button[data-power="${id}"]`)
    this.pointerOrigin = pointerArm?.button ?? null
    this.previousCursor = this.dom.style.cursor
    this.dom.style.cursor = 'crosshair'
    this.liveRegion.classList.add('active')
    this.liveRegion.classList.remove('teaching')
    this.instruction.textContent = ''
    this.onActiveChange?.(true)

    if (pointerArm) {
      this.keyboardMode = false
      this.activePointerId = pointerArm.pointerId
      this.touchStart = pointerArm.touch ? pointerArm : null
      this.updateFromPointer(pointerArm.clientX, pointerArm.clientY)
      return
    }

    this.keyboardMode = true
    this.activePointerId = null
    if (this.teaching) this.instruction.textContent = 'Arrows to aim · Enter to cast'
    this.setTarget(0, 0)
  }

  setTeaching(visible: boolean): void {
    this.teaching = visible
    if (!this.activePower) this.showIdleHint()
  }

  private showIdleHint(): void {
    this.liveRegion.classList.toggle('teaching', this.teaching)
    this.targetName.textContent = ''
    this.instruction.textContent = this.teaching ? 'Drag a power onto the island' : ''
  }

  cancel(returnFocus = false): void {
    if (!this.activePower) return
    this.setCancelPreview(false)
    this.activePower = null
    this.activePointerId = null
    this.pendingPointer = null
    this.touchStart = null
    this.awaitingTap = false
    this.keyboardMode = false
    this.hideReticle()
    this.pointerOrigin?.removeAttribute('data-tap-armed')
    this.pointerOrigin = null
    this.dom.style.cursor = this.previousCursor
    this.liveRegion.classList.remove('active')
    this.showIdleHint()
    if (returnFocus) this.focusOrigin?.focus({ preventScroll: true })
    this.focusOrigin = null
    this.onActiveChange?.(false)
  }

  update(): void {
    if (!this.activePower || this.cancelPreview || !this.validTarget) return
    this.reticle.position.y = this.island.sampleHeight(this.targetX, this.targetZ) + 0.08
    this.setTargetKind(this.world.resolveTarget(this.targetX, this.targetZ))

    this.camera.updateWorldMatrix(true, false)
    const point = this.reticle.getWorldPosition(this.reticleScreen).project(this.camera)
    const inView = Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1 && Math.abs(point.z) <= 1
    this.liveRegion.classList.toggle('at-reticle', inView)
    if (inView) {
      this.liveRegion.style.setProperty('--target-x', `${(point.x + 1) * 50}%`)
      this.liveRegion.style.setProperty('--target-y', `${(1 - point.y) * 50}%`)
    }
  }

  private hideReticle(): void {
    this.validTarget = false
    this.reticle.visible = false
    this.liveRegion.classList.remove('at-reticle')
  }

  private readonly capturePointerArm = (event: PointerEvent): void => {
    if (!event.isPrimary || event.button !== 0) return
    if (this.awaitingTap && event.target === this.dom && this.activePointerId === null) {
      this.activePointerId = event.pointerId
      this.touchStart = { clientX: event.clientX, clientY: event.clientY }
      this.updateFromPointer(event.clientX, event.clientY)
      return
    }
    const button = powerButton(event.target)
    const id = button?.dataset.power as PowerId | undefined
    if (!button || !id) {
      this.pendingPointer = null
      return
    }
    this.pendingPointer = {
      id,
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      button,
      touch: event.pointerType === 'touch',
    }
  }

  private readonly movePointer = (event: PointerEvent): void => {
    if (!this.activePower || this.keyboardMode || event.pointerId !== this.activePointerId) return
    if (this.cancelMovedTap(event)) return
    this.updateFromPointer(event.clientX, event.clientY)
  }

  private readonly releasePointer = (event: PointerEvent): void => {
    if (!this.activePower || this.keyboardMode || event.pointerId !== this.activePointerId) return
    if (this.cancelMovedTap(event)) return
    this.updateFromPointer(event.clientX, event.clientY)
    if (this.cancelPreview) {
      if (this.touchStart && !this.awaitingTap) {
        this.touchStart = null
        this.activePointerId = null
        this.awaitingTap = true
        this.setCancelPreview(false)
        this.pointerOrigin?.setAttribute('data-tap-armed', '')
        this.instruction.textContent = 'Tap the island to cast'
        return
      }
      this.cancel(false)
      return
    }
    if (this.validTarget) this.fire()
    else this.cancel(false)
  }

  private readonly cancelPointer = (event: PointerEvent): void => {
    if (event.pointerId === this.activePointerId) this.cancel(false)
  }

  private cancelMovedTap(event: PointerEvent): boolean {
    if (!this.touchStart || Math.hypot(
      event.clientX - this.touchStart.clientX, event.clientY - this.touchStart.clientY,
    ) <= TAP_SLOP) return false

    this.touchStart = null
    if (!this.awaitingTap) return false
    this.cancel(false)
    return true
  }

  handleKey(event: KeyboardEvent): void {
    if (!this.activePower) return
    if (event.key === 'Escape') {
      event.preventDefault()
      this.cancel(true)
      return
    }
    if (!this.keyboardMode) return
    const target = event.target
    if ((event.key === 'Enter' || event.key === ' ') && target !== this.focusOrigin
      && target instanceof Element && target.closest('button, a[href], [role="button"]')) return
    if (event.key === 'Enter') {
      event.preventDefault()
      this.fire()
      return
    }
    if (event.key === ' ') {
      event.preventDefault()
      return
    }

    this.camera.getWorldDirection(this.cameraForward)
    this.island.group.getWorldQuaternion(this.islandWorldRotation)
    this.cameraForward.applyQuaternion(this.islandWorldRotation.invert())
    const offset = cameraRelativeOffset(
      event.key,
      this.cameraForward.x,
      this.cameraForward.z,
    )
    if (!offset) return
    event.preventDefault()
    const x = this.targetX + offset[0]
    const z = this.targetZ + offset[1]
    if (Math.hypot(x, z) <= ISLAND_RADIUS - 0.5) this.setTarget(x, z)
  }

  private updateFromPointer(clientX: number, clientY: number): void {
    const cancelSurface = this.pointerOrigin?.closest<HTMLElement>('.power-shell')
      ?? this.pointerOrigin
    const mode = pointerDragMode(
      clientX,
      clientY,
      cancelSurface?.getBoundingClientRect() ?? null,
    )
    this.setCancelPreview(mode === 'cancel')
    if (this.cancelPreview) return

    if (document.elementFromPoint(clientX, clientY) !== this.dom) {
      this.hideReticle()
      this.targetName.textContent = 'Move over the island'
      return
    }

    const rect = this.dom.getBoundingClientRect()
    this.pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    )
    this.camera.updateMatrixWorld()
    this.island.topMesh.updateWorldMatrix(true, false)
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hit = this.raycaster.intersectObject(this.island.topMesh, false)[0]
    if (!hit) {
      this.hideReticle()
      this.targetName.textContent = 'Move over the island'
      return
    }
    const local = this.island.group.worldToLocal(hit.point.clone())
    this.setTarget(local.x, local.z)
  }

  private setCancelPreview(active: boolean): void {
    if (this.cancelPreview === active) return
    this.cancelPreview = active
    this.pointerOrigin?.toggleAttribute('data-cancel-target', active)

    if (active) {
      this.hideReticle()
      this.targetName.textContent = this.touchStart ? '' : 'Release to cancel'
      return
    }

    // Force the next raycast to restore its visible target label even when the
    // pointer returns to the same target kind it was over before cancellation.
    this.targetName.textContent = ''
  }

  private setTarget(x: number, z: number): void {
    this.targetX = x
    this.targetZ = z
    this.validTarget = true
    this.reticle.position.set(x, this.island.sampleHeight(x, z) + 0.08, z)
    this.reticle.visible = true
    this.setTargetKind(this.world.resolveTarget(x, z))
  }

  private setTargetKind(kind: TargetKind): void {
    if (kind === this.targetKind && this.targetName.textContent === TARGET_LABELS[kind]) return
    this.targetKind = kind
    this.targetName.textContent = TARGET_LABELS[kind]
  }

  private fire(): void {
    if (!this.activePower || !this.validTarget) return
    const { activePower, targetX, targetZ } = this
    this.cancel(false)
    this.onFire(activePower, targetX, targetZ)
  }
}
