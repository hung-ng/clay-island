export type Vec3 = { x: number; y: number; z: number }
export type CameraPose = { position: Vec3; target: Vec3 }

export const CAMERA_HOME: CameraPose = {
  position: { x: 29.5, y: 12, z: 6.3 },
  target: { x: 0, y: 0, z: 0 },
}

export const CAMERA_HOME_FOV = 33

type CameraLens = { fov: number; offsetY: number }

export type IslandFraming = {
  home: CameraPose
  distanceScale: number
  introLens: CameraLens
  homeLens: CameraLens
}

const PORTRAIT_HOME_AZIMUTH = 68 * Math.PI / 180

function fitFraming(needed: number, maxScale: number): { fov: number; distanceScale: number } {
  const distanceScale = Math.min(maxScale, Math.max(1, needed / Math.tan(41 * Math.PI / 180)))
  return { fov: Math.atan(needed / distanceScale) * 360 / Math.PI, distanceScale }
}

export function islandFraming(
  width: number, height: number, topInset: number, bottomInset: number,
): IslandFraming {
  const aspect = width / height
  const safeHeight = Math.max(height / 2, height - topInset - bottomInset)
  const safeScale = Math.max(1, 0.84 * height / safeHeight)
  const vertical = Math.tan(CAMERA_HOME_FOV * Math.PI / 360) * safeScale
  const { x, y, z } = CAMERA_HOME.position
  const maxScale = CAMERA_LIMITS.maxDistance / Math.hypot(x, y, z)
  const portrait = 1 - smooth01((aspect - 0.55) / 0.35)
  // The opening fits the rim. Portrait gameplay frames the village and its target footprints.
  const intro = fitFraming(Math.max(vertical, 0.49 / aspect), maxScale)
  const play = fitFraming(Math.max(vertical, (0.49 - 0.17 * portrait) / aspect), maxScale)
  const { distanceScale } = play
  const desktopAzimuth = Math.atan2(z, x)
  const azimuth = desktopAzimuth + (PORTRAIT_HOME_AZIMUTH - desktopAzimuth) * portrait
  const radius = Math.hypot(x, z)
  const position = portrait === 0 ? { x, y, z } : {
    x: radius * Math.cos(azimuth), y, z: radius * Math.sin(azimuth),
  }
  const offsetY = (bottomInset - topInset) / 2 - Math.min(1, aspect) * 0.045 * height
  return {
    home: {
      position: { x: position.x * distanceScale, y: y * distanceScale, z: position.z * distanceScale },
      target: CAMERA_HOME.target,
    },
    distanceScale: intro.distanceScale,
    introLens: { fov: intro.fov, offsetY },
    homeLens: { fov: play.fov, offsetY: offsetY + 0.11 * safeHeight * portrait },
  }
}

export const CAMERA_LIMITS = {
  minDistance: 8,
  maxDistance: 55,
  targetRadius: 7.5,
  minPolarAngle: 0.6,
  nearMaxPolarAngle: 1.28,
  farMaxPolarAngle: 1.35,
  polarRelaxDistance: 25,
  resetSeconds: 0.7,
  idleSeconds: 8,
  recenterSeconds: 1.2,
} as const

export function clampCameraTarget(target: Vec3, maxHeight = 0): Vec3 {
  const radius = Math.hypot(target.x, target.z)
  const scale = radius > CAMERA_LIMITS.targetRadius
    ? CAMERA_LIMITS.targetRadius / radius
    : 1
  const y = Math.min(Math.max(target.y, 0), maxHeight)
  return { x: target.x * scale, y, z: target.z * scale }
}

export type CelebrationAct = 1 | 2 | 3

/** Bursts sit centre-frame: the celebration target floats this far above ground. */
export const CELEBRATION_TARGET_LIFT = 3.5

/**
 * Three-act celebration choreography over the 14-second timeline:
 * close protected view while villagers gather, a pull-back that settles before
 * the first launch, and the widest pose for the finale. `at` is seconds since
 * gathering began.
 */
export const CELEBRATION_ACTS: readonly {
  act: CelebrationAct
  at: number
  distance: number
  height: number
  seconds: number
}[] = [
  { act: 1, at: 0, distance: 24, height: 9, seconds: 1.6 },
  { act: 2, at: 3.2, distance: 40, height: 15, seconds: 0.8 },
  { act: 3, at: 11, distance: CAMERA_LIMITS.maxDistance, height: 20, seconds: 0.8 },
] as const

/** The Act 1 gesture lock always releases at the Act 2 boundary. */
export const CELEBRATION_INTRO_LOCK_SECONDS = CELEBRATION_ACTS[1]!.at
  - CELEBRATION_ACTS[0]!.at

/** An act's launcher-relative pose that preserves the player's current azimuth. */
export function celebrationActPose(
  act: CelebrationAct,
  current: CameraPose,
  centre: { x: number; z: number },
): CameraPose {
  const spec = CELEBRATION_ACTS[act - 1]!
  const target = clampCameraTarget(
    { x: centre.x, y: CELEBRATION_TARGET_LIFT, z: centre.z },
    CELEBRATION_TARGET_LIFT,
  )
  const dx = current.position.x - current.target.x
  const dz = current.position.z - current.target.z
  const length = Math.hypot(dx, dz)
  const direction = length > 1e-6
    ? { x: dx / length, z: dz / length }
    : { x: 0, z: 1 }
  const rise = spec.height - target.y
  const horizontalDistance = Math.sqrt(Math.max(0, spec.distance ** 2 - rise ** 2))
  return {
    position: {
      x: target.x + direction.x * horizontalDistance,
      y: spec.height,
      z: target.z + direction.z * horizontalDistance,
    },
    target,
  }
}

export function maxPolarAngleAt(distance: number): number {
  const span = CAMERA_LIMITS.polarRelaxDistance - CAMERA_LIMITS.minDistance
  const t = Math.max(0, Math.min(1, (distance - CAMERA_LIMITS.minDistance) / span))
  return CAMERA_LIMITS.nearMaxPolarAngle
    + (CAMERA_LIMITS.farMaxPolarAngle - CAMERA_LIMITS.nearMaxPolarAngle) * t
}

/** Below this distance the orbit target sits fully on the ground under it. */
const SURFACE_TARGET_NEAR = 12
/** Beyond this distance the target stays at the island's centre of mass. */
const SURFACE_TARGET_FAR = 30
/** Roughly villager chest height, so close-ups centre on people, not dirt. */
const SURFACE_TARGET_EYE = 0.8

/**
 * The lowest the orbit target may sit when the camera is this close. Far away
 * the target stays at y=0, the middle of the island's mass, which frames the
 * whole diorama. Up close y=0 is buried under the meadow's dome, so a plain
 * zoom aims below the grass and pushes everyone off the top of the frame; the
 * target rides up to just above the ground instead.
 */
export function surfaceTargetFloor(groundY: number, distance: number): number {
  const closeness = 1 - smooth01(
    (distance - SURFACE_TARGET_NEAR) / (SURFACE_TARGET_FAR - SURFACE_TARGET_NEAR),
  )
  return closeness * Math.max(0, groundY + SURFACE_TARGET_EYE)
}

export function smooth01(value: number): number {
  const t = Math.max(0, Math.min(1, value))
  return t * t * (3 - 2 * t)
}
