import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { CAMERA_HOME, islandFraming } from './policy'
import { CameraController, type CameraControlsPort } from './controller'

function fakeControls(): CameraControlsPort & { emit(type: 'start' | 'end'): void } {
  const listeners = { start: new Set<() => void>(), end: new Set<() => void>() }
  return {
    target: new THREE.Vector3(),
    cursor: new THREE.Vector3(),
    enabled: true,
    autoRotate: false,
    autoRotateSpeed: 0,
    enableDamping: false,
    enablePan: false,
    screenSpacePanning: true,
    zoomToCursor: false,
    minDistance: 0,
    maxDistance: Infinity,
    minTargetRadius: 0,
    maxTargetRadius: Infinity,
    touches: {},
    minPolarAngle: 0,
    maxPolarAngle: Math.PI,
    update: vi.fn(),
    dispose: vi.fn(),
    addEventListener: (type, listener) => listeners[type].add(listener),
    removeEventListener: (type, listener) => listeners[type].delete(listener),
    emit: type => { for (const listener of listeners[type]) listener() },
  }
}

describe('CameraController', () => {
  it('configures the constrained diorama controls', () => {
    const controls = fakeControls()
    const subject = new CameraController({
      camera: new THREE.PerspectiveCamera(),
      dom: new EventTarget() as HTMLElement,
      autoRotate: true,
      reducedMotion: () => false,
      controls,
    })

    expect(controls).toMatchObject({
      enablePan: true,
      enableDamping: true,
      zoomToCursor: true,
      minDistance: 8,
      maxDistance: 55,
      minPolarAngle: 0.6,
      maxPolarAngle: 1.35,
      maxTargetRadius: 7.5,
      autoRotateSpeed: 0.35,
    })
    expect(controls.cursor.toArray()).toEqual([0, 0, 0])
    expect(controls.touches).toEqual({ ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN })
    subject.dispose()
  })

  it('lifts a close orbit onto the ground and leaves authored shots alone', () => {
    const camera = new THREE.PerspectiveCamera()
    const controls = fakeControls()
    const subject = new CameraController({
      camera,
      dom: new EventTarget() as HTMLElement,
      autoRotate: false,
      reducedMotion: () => false,
      controls,
      groundHeight: () => 2,
    })
    const close = { position: { x: 0, y: 4, z: 10 }, target: { x: 0, y: 0, z: 0 } }

    subject.lock('prologue')
    subject.setPose(close)
    subject.update(1 / 60)
    expect(controls.target.y).toBe(0)

    subject.unlock('prologue')
    subject.update(1 / 60)
    expect(controls.target.y).toBeCloseTo(2.8)
    // The camera rose with the target, so the viewing angle is unchanged.
    expect(camera.position.y).toBeCloseTo(6.8)

    subject.setPose(CAMERA_HOME)
    subject.update(1 / 60)
    expect(controls.target.y).toBe(0)
    subject.dispose()
  })

  it('composes lock reasons without unlocking another owner', () => {
    const controls = fakeControls()
    const subject = new CameraController({
      camera: new THREE.PerspectiveCamera(),
      dom: new EventTarget() as HTMLElement,
      autoRotate: true,
      reducedMotion: () => false,
      controls,
    })
    subject.lock('journal')
    subject.lock('settings')
    subject.unlock('journal')
    expect(controls.enabled).toBe(false)
    subject.unlock('settings')
    expect(controls.enabled).toBe(true)
  })

  it('holds a close orbit steady while aiming a power and after releasing it', () => {
    const camera = new THREE.PerspectiveCamera()
    const subject = new CameraController({
      camera,
      dom: new EventTarget() as HTMLElement,
      autoRotate: false,
      reducedMotion: () => false,
      controls: fakeControls(),
      groundHeight: () => 2,
    })
    subject.setPose({ position: { x: 0, y: 4, z: 10 }, target: { x: 0, y: 0, z: 0 } })
    subject.update(1 / 60)
    const before = subject.pose()
    const rotation = camera.quaternion.toArray()
    expect(before.target.y).toBeCloseTo(2.8)

    subject.lock('targeting')
    subject.update(1 / 60)
    expect(subject.pose()).toEqual(before)
    expect(camera.quaternion.toArray()).toEqual(rotation)

    subject.unlock('targeting')
    subject.update(1 / 60)
    expect(subject.pose()).toEqual(before)
    expect(camera.quaternion.toArray()).toEqual(rotation)
  })

  it('reaches exact home after a reset and lets user input cancel the tween', () => {
    const camera = new THREE.PerspectiveCamera()
    const controls = fakeControls()
    const subject = new CameraController({
      camera,
      dom: new EventTarget() as HTMLElement,
      autoRotate: false,
      reducedMotion: () => false,
      controls,
    })
    camera.position.set(4, 9, 20)
    controls.target.set(3, 0, 4)
    subject.reset()
    subject.update(0.7)
    expect(subject.pose()).toEqual(CAMERA_HOME)
    expect(controls.target.toArray()).toEqual([0, 0, 0])

    camera.position.set(4, 9, 20)
    subject.reset()
    controls.emit('start')
    subject.update(0.7)
    expect(camera.position.toArray()).toEqual([4, 9, 20])
  })

  it('uses the current viewport framing when resetting', () => {
    const phone = islandFraming(390, 844, 64, 140)
    const subject = new CameraController({
      camera: new THREE.PerspectiveCamera(),
      dom: new EventTarget() as HTMLElement,
      autoRotate: false,
      reducedMotion: () => false,
      controls: fakeControls(),
      homePose: () => phone.home,
    })
    subject.reset()
    subject.update(0.7)
    expect(subject.pose()).toEqual(phone.home)
  })

  it('refreshes the home pose on viewport changes and keeps a manual orbit', () => {
    const desktop = islandFraming(1920, 1080, 64, 111).home
    const phone = islandFraming(390, 844, 64, 140).home
    let home = desktop
    const subject = new CameraController({
      camera: new THREE.PerspectiveCamera(),
      dom: new EventTarget() as HTMLElement,
      autoRotate: false,
      reducedMotion: () => false,
      controls: fakeControls(),
      homePose: () => home,
    })
    subject.setPose(desktop)
    home = phone
    subject.refreshHome(desktop)
    expect(subject.pose()).toEqual(phone)

    const orbit = { position: { x: -8, y: 10, z: 21 }, target: { x: 2, y: 0, z: 0 } }
    subject.setPose(orbit)
    home = desktop
    subject.refreshHome(phone)
    expect(subject.pose()).toEqual(orbit)
  })

  it('retargets an in-flight reset without jumping or extending it', () => {
    const desktop = islandFraming(1920, 1080, 64, 111).home
    const phone = islandFraming(390, 844, 64, 140).home
    let home = desktop
    const subject = new CameraController({
      camera: new THREE.PerspectiveCamera(),
      dom: new EventTarget() as HTMLElement,
      autoRotate: false,
      reducedMotion: () => false,
      controls: fakeControls(),
      homePose: () => home,
    })
    subject.setPose({ position: { x: 8, y: 10, z: 21 }, target: { x: 2, y: 0, z: 0 } })
    subject.reset()
    subject.update(0.3)
    const beforeResize = subject.pose()
    home = phone
    subject.refreshHome(desktop)
    expect(subject.pose()).toEqual(beforeResize)
    subject.update(0.4)
    expect(subject.pose()).toEqual(phone)
  })

  it('applies the exact reset pose after controls damping has updated', () => {
    const camera = new THREE.PerspectiveCamera()
    const controls = fakeControls()
    controls.update = vi.fn(() => camera.position.addScalar(1))
    const subject = new CameraController({
      camera,
      dom: new EventTarget() as HTMLElement,
      autoRotate: false,
      reducedMotion: () => false,
      controls,
    })
    camera.position.set(4, 9, 20)
    subject.reset()
    subject.update(0.7)
    expect(subject.pose()).toEqual(CAMERA_HOME)
    expect(controls.target.toArray()).toEqual([0, 0, 0])
  })

  it('reduced motion applies reset immediately and never auto-rotates', () => {
    const camera = new THREE.PerspectiveCamera()
    const controls = fakeControls()
    const subject = new CameraController({
      camera,
      dom: new EventTarget() as HTMLElement,
      autoRotate: true,
      reducedMotion: () => true,
      controls,
    })
    camera.position.set(1, 2, 3)
    subject.reset()
    expect(subject.pose()).toEqual(CAMERA_HOME)
    subject.update(20)
    expect(controls.autoRotate).toBe(false)
  })

  it('finishes an in-flight reset if reduced motion becomes active', () => {
    let reduced = false
    const camera = new THREE.PerspectiveCamera()
    const controls = fakeControls()
    const subject = new CameraController({
      camera,
      dom: new EventTarget() as HTMLElement,
      autoRotate: true,
      reducedMotion: () => reduced,
      controls,
    })
    camera.position.set(1, 2, 3)
    subject.reset()
    subject.update(0.2)
    reduced = true
    subject.update(0.01)
    expect(subject.pose()).toEqual(CAMERA_HOME)
    expect(controls.autoRotate).toBe(false)
  })

  it('recentres before auto-rotating after an idle user interaction', () => {
    const camera = new THREE.PerspectiveCamera()
    camera.position.copy(new THREE.Vector3(
      CAMERA_HOME.position.x,
      CAMERA_HOME.position.y,
      CAMERA_HOME.position.z,
    ))
    const controls = fakeControls()
    controls.target.set(4, 0, 3)
    const subject = new CameraController({
      camera,
      dom: new EventTarget() as HTMLElement,
      autoRotate: true,
      reducedMotion: () => false,
      controls,
    })

    controls.emit('start')
    controls.emit('end')
    subject.update(8)
    expect(controls.autoRotate).toBe(false)
    expect(controls.target.toArray()).toEqual([4, 0, 3])
    subject.update(1.2)
    expect(controls.target.toArray()).toEqual([0, 0, 0])
    expect(controls.autoRotate).toBe(true)
  })

  it('can disable automatic recentering while idle', () => {
    const camera = new THREE.PerspectiveCamera()
    const controls = fakeControls()
    controls.target.set(4, 0, 3)
    const subject = new CameraController({
      camera,
      dom: new EventTarget() as HTMLElement,
      autoRotate: true,
      reducedMotion: () => false,
      controls,
    })

    controls.emit('start')
    controls.emit('end')
    subject.setAutoRotate(false)
    subject.update(20)
    expect(controls.target.toArray()).toEqual([4, 0, 3])
    expect(controls.autoRotate).toBe(false)
  })

  it('suppresses automatic motion without locking manual controls', () => {
    const camera = new THREE.PerspectiveCamera()
    const controls = fakeControls()
    const subject = new CameraController({
      camera,
      dom: new EventTarget() as HTMLElement,
      autoRotate: true,
      reducedMotion: () => false,
      controls,
    })

    subject.suppressAutoMotion('celebration')
    subject.update(20)
    expect(controls.enabled).toBe(true)
    expect(controls.update).toHaveBeenCalled()
    expect(controls.autoRotate).toBe(false)

    subject.releaseAutoMotion('celebration')
    subject.update(8)
    expect(controls.autoRotate).toBe(true)
  })

  it('suggests a pose only while the user-interaction revision is current', () => {
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(0, 14, 34)
    const controls = fakeControls()
    const subject = new CameraController({
      camera,
      dom: new EventTarget() as HTMLElement,
      autoRotate: true,
      reducedMotion: () => false,
      controls,
    })
    const revision = subject.userInteractionRevision
    const suggested = {
      position: { x: 10, y: 12, z: 24 },
      target: { x: 2, y: 0, z: 1 },
    }

    expect(subject.suggestPose(suggested, revision)).toBe(true)
    subject.update(0.4)
    const interruptedPosition = camera.position.toArray()
    const interruptedTarget = controls.target.toArray()
    controls.emit('start')
    subject.update(1)

    expect(controls.enabled).toBe(true)
    expect(camera.position.toArray()).toEqual(interruptedPosition)
    expect(controls.target.toArray()).toEqual(interruptedTarget)
    expect(subject.userInteractionRevision).toBe(revision + 1)
    expect(subject.suggestPose(suggested, revision)).toBe(false)
  })

  it('treats Reset Camera as input and skips suggestions for motion or modal locks', () => {
    let reduced = true
    const controls = fakeControls()
    const subject = new CameraController({
      camera: new THREE.PerspectiveCamera(),
      dom: new EventTarget() as HTMLElement,
      autoRotate: true,
      reducedMotion: () => reduced,
      controls,
    })
    const suggested = { position: { x: 0, y: 12, z: 26 }, target: { x: 0, y: 0, z: 0 } }
    const revision = subject.userInteractionRevision

    expect(subject.suggestPose(suggested, revision)).toBe(false)
    reduced = false
    subject.lock('journal')
    expect(subject.suggestPose(suggested, revision)).toBe(false)
    subject.unlock('journal')
    subject.reset()
    expect(subject.userInteractionRevision).toBe(revision + 1)
    expect(subject.suggestPose(suggested, revision)).toBe(false)
  })

  it('composes duplicate auto-motion reasons idempotently', () => {
    const controls = fakeControls()
    const subject = new CameraController({
      camera: new THREE.PerspectiveCamera(),
      dom: new EventTarget() as HTMLElement,
      autoRotate: true,
      reducedMotion: () => false,
      controls,
    })
    subject.suppressAutoMotion('celebration')
    subject.suppressAutoMotion('celebration')
    subject.releaseAutoMotion('celebration')
    subject.update(8)
    expect(controls.enabled).toBe(true)
    expect(controls.autoRotate).toBe(true)
  })

  it('suppresses only the context menu paired with a canvas right-button press', () => {
    const dom = new EventTarget()
    const subject = new CameraController({
      camera: new THREE.PerspectiveCamera(),
      dom: dom as HTMLElement,
      autoRotate: false,
      reducedMotion: () => false,
      controls: fakeControls(),
    })
    const unpaired = new Event('contextmenu', { cancelable: true })
    dom.dispatchEvent(unpaired)
    expect(unpaired.defaultPrevented).toBe(false)

    const rightDown = new Event('pointerdown')
    Object.defineProperty(rightDown, 'button', { value: 2 })
    dom.dispatchEvent(rightDown)
    const paired = new Event('contextmenu', { cancelable: true })
    dom.dispatchEvent(paired)
    expect(paired.defaultPrevented).toBe(true)

    const following = new Event('contextmenu', { cancelable: true })
    dom.dispatchEvent(following)
    expect(following.defaultPrevented).toBe(false)
    subject.dispose()
  })
})

describe('celebration intro lock and target lift', () => {
  const actPose = {
    position: { x: 0, y: 9, z: 22 },
    target: { x: 0, y: 3.5, z: 0 },
  }

  function build(reducedMotion = () => false) {
    const controls = fakeControls()
    const subject = new CameraController({
      camera: new THREE.PerspectiveCamera(),
      dom: new EventTarget() as HTMLElement,
      autoRotate: false,
      reducedMotion,
      controls,
    })
    return { controls, subject }
  }

  it('locks, glides while locked, and releases itself at the bound', () => {
    const { controls, subject } = build()
    expect(subject.beginCelebrationIntro(actPose, 1, 4)).toBe(true)
    expect(controls.enabled).toBe(false)
    subject.update(0.5)
    expect(controls.enabled).toBe(false)
    subject.update(1)
    expect(controls.enabled).toBe(false)
    subject.update(3)
    expect(controls.enabled).toBe(true)
  })

  it('refuses during a gesture, under reduced motion, and under another lock', () => {
    const dragging = build()
    dragging.controls.emit('start')
    expect(dragging.subject.userInteracting).toBe(true)
    expect(dragging.subject.beginCelebrationIntro(actPose, 1, 4)).toBe(false)
    expect(dragging.controls.enabled).toBe(true)

    const reduced = build(() => true)
    expect(reduced.subject.beginCelebrationIntro(actPose, 1, 4)).toBe(false)

    const modal = build()
    modal.subject.lock('journal')
    expect(modal.subject.beginCelebrationIntro(actPose, 1, 4)).toBe(false)
  })

  it('ends early idempotently without unlocking another owner', () => {
    const { controls, subject } = build()
    subject.beginCelebrationIntro(actPose, 1, 4)
    subject.lock('settings')
    subject.endCelebrationIntro()
    subject.endCelebrationIntro()
    expect(controls.enabled).toBe(false)
    subject.unlock('settings')
    expect(controls.enabled).toBe(true)
    subject.update(10)
    expect(controls.enabled).toBe(true)
  })

  it('eases the lifted target ceiling up and clamps back down on release', () => {
    const { controls, subject } = build()
    subject.setTargetLift(3.5)
    expect(subject.suggestPose(actPose, subject.userInteractionRevision, 0.5)).toBe(true)
    subject.update(1)
    expect(controls.target.y).toBeCloseTo(3.5)
    subject.setTargetLift(0)
    subject.update(1)
    expect(controls.target.y).toBe(0)
  })

  it('snaps the lift and skips intro travel under reduced motion', () => {
    const { controls, subject } = build(() => true)
    subject.setTargetLift(3.5)
    subject.setPose(actPose)
    expect(controls.target.y).toBeCloseTo(3.5)
    subject.setTargetLift(0)
    subject.update(0.01)
    expect(controls.target.y).toBe(0)
  })
})
