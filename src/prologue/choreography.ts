import { CAMERA_HOME, smooth01, type CameraPose, type IslandFraming, type Vec3 } from '../camera/policy'
import { DAY_PERIOD, GOLDEN_T, sampleAt, type DayParams } from '../core/dayClock'
import type { VillagerProloguePose } from '../villagers/model'
import { TIMING } from '../ui/tokens'
import { INITIAL_HANDOFF_FRAME, type InitialVillagerSpec, type InitialWorldBlueprint } from '../world/blueprint'
import { islandSurfaceY } from '../world/island'

const FPS = TIMING.fps
export const PROLOGUE_DURATION = INITIAL_HANDOFF_FRAME / FPS
export const TITLE_HOLD = 1.2
export const PROLOGUE_PULLBACK_START = 7.8
export const PROLOGUE_CLOUD_DRIFT = 7

const INITIAL_TREE_GROWTH = 0.32

export const TREE_CHOPS = [
  { tree: 4, at: 3.75, actor: 0 },
  { tree: 5, at: 5.05, actor: 2 },
] as const

const CHOP_FALL = 0.45
const CHOP_REGROW = 3.1

function forestGrowthAt(elapsed: number): number {
  return lerpNumber(INITIAL_TREE_GROWTH, 1, smooth01(elapsed / PROLOGUE_DURATION))
}

function treeGrowthAt(elapsed: number, tree: number): number {
  const base = forestGrowthAt(elapsed)
  const chop = TREE_CHOPS.find(entry => entry.tree === tree)
  if (!chop || elapsed < chop.at) return base
  const fall = smooth01((elapsed - chop.at) / CHOP_FALL)
  const regrow = smooth01((elapsed - chop.at - CHOP_FALL) / CHOP_REGROW)
  return base * (1 - fall) + base * fall * regrow
}

export const HUT_BEATS = [
  [2.8, 4.3, 5.75],
  [3.1, 4.65, 6.1],
  [3.4, 4.95, 7.9],
] as const
export const CAMPFIRE_BEATS = [5.8, 6.2, 6.6] as const
export const CAMPFIRE_IGNITE = 6.9

const HUT_BUILD_WINDOWS = [
  [1.6, 8.4],
  [2, 8.9],
  [2.4, 9.6],
] as const

export type PrologueCue = {
  at: number
  kind: 'growth' | 'step' | 'hammer' | 'chop' | 'place' | 'ignite'
  actor?: number
}

export const PROLOGUE_CUES = ([
  { at: 1.45, kind: 'growth' },
  { at: 1.8, kind: 'step', actor: 0 },
  { at: 2.05, kind: 'step', actor: 2 },
  { at: 2.3, kind: 'step', actor: 4 },
  ...HUT_BEATS.flatMap((beats, hut) => beats.map((at, index): PrologueCue => ({
    at, kind: 'hammer', actor: hut * 2 + index % 2,
  }))),
  ...TREE_CHOPS.map(({ at, actor }): PrologueCue => ({ at, kind: 'chop', actor })),
  ...CAMPFIRE_BEATS.map((at, index): PrologueCue => ({ at, kind: 'place', actor: 4 + index % 2 })),
  { at: CAMPFIRE_IGNITE, kind: 'ignite', actor: 5 },
  { at: 8.6, kind: 'growth' },
] satisfies PrologueCue[]).sort((a, b) => a.at - b.at) as readonly PrologueCue[]

export type ActorState = {
  position: { x: number; y: number; z: number }
  facing: number
  pose: VillagerProloguePose
  carry: 'wood' | 'stone' | null
  frame: number
}

export type PrologueState = {
  elapsed: number
  frame: number
  /** Forest-wide growth, unaffected by felling. */
  treeGrowth: number
  /** Per-tree growth including chop dips and regrowth, indexed by tree. */
  treeGrowths: readonly number[]
  hutStages: readonly [number, number, number]
  campfireProgress: number
  ignited: boolean
  campfireBeat: number
  actorStates: readonly ActorState[]
  camera: CameraPose
  day: DayParams
  reducedMotion: boolean
  finished: boolean
}

type GroundPoint = { x: number; y: number; z: number }

function point(x: number, z: number): GroundPoint {
  return { x, y: islandSurfaceY(x, z), z }
}

function lerpNumber(from: number, to: number, progress: number): number {
  return from + (to - from) * progress
}

function lerpPoint(from: GroundPoint, to: GroundPoint, progress: number): GroundPoint {
  return point(
    lerpNumber(from.x, to.x, progress),
    lerpNumber(from.z, to.z, progress),
  )
}

function facing(position: GroundPoint, target: { x: number; z: number }): number {
  return Math.atan2(target.x - position.x, target.z - position.z)
}

function progressBetween(elapsed: number, from: number, to: number): number {
  return smooth01((elapsed - from) / (to - from))
}

function hutGrowth(elapsed: number, index: number): number {
  const window = HUT_BUILD_WINDOWS[index]
  if (!window) throw new RangeError(`Missing prologue hut window ${index}`)
  const [from, to] = window
  return smooth01((elapsed - from) / (to - from))
}

// One evening, night and sunrise. Hold the golden look on both sides of the cut to gameplay.
const DAY_BEATS = [
  [TITLE_HOLD, GOLDEN_T],
  [3.4, 229],
  [5.5, 238],
  [6.55, 250],
  [8.0, DAY_PERIOD],
  [8.95, DAY_PERIOD + 12],
  [9.85, DAY_PERIOD + 38],
  [11.55, DAY_PERIOD + GOLDEN_T],
] as const

export function prologueDayParams(elapsed: number, reducedMotion = false): DayParams {
  if (reducedMotion || elapsed <= TITLE_HOLD || elapsed >= 11.55) return sampleAt(GOLDEN_T)
  for (let index = 1; index < DAY_BEATS.length; index++) {
    const [to, phase] = DAY_BEATS[index]!
    if (elapsed > to) continue
    const [from, previousPhase] = DAY_BEATS[index - 1]!
    return sampleAt(lerpNumber(previousPhase, phase, progressBetween(elapsed, from, to)))
  }
  return sampleAt(GOLDEN_T)
}

function workPoint(target: { x: number; z: number }, side: number, radius: number): GroundPoint {
  const length = Math.hypot(target.x, target.z)
  if (length <= Number.EPSILON) return point(side * radius, 0)
  const outwardX = target.x / length
  const outwardZ = target.z / length
  const tangentX = -outwardZ
  const tangentZ = outwardX
  return point(
    target.x + outwardX * radius + tangentX * side * 0.72,
    target.z + outwardZ * radius + tangentZ * side * 0.72,
  )
}

/** Seconds for one fetch -> hut -> fetch loop. Night slows the cadence. */
const CIRCUIT_SECONDS = 2.6
const NIGHT_CIRCUIT_SCALE = 1.45
const CIRCUIT_PHASE_STEP = 1 / FPS

/** A triangle wave in 0..1 -> 1 -> 0, so the loop reverses without a jump. */
function pingPong(value: number): number {
  const wrapped = ((value % 1) + 1) % 1
  return wrapped < 0.5 ? wrapped * 2 : (1 - wrapped) * 2
}

/**
 * Where an actor fetches materials from. Star light draws the pile inward at
 * night so the shift clusters more tightly around the campfire glow.
 */
function fetchPoint(actor: number, nightAmount = 0): GroundPoint {
  const angle = actor / 6 * Math.PI * 2 + Math.PI / 5
  const amount = Math.max(0, Math.min(1, nightAmount))
  const radius = lerpNumber(3.1, 2.3, amount)
  return point(Math.cos(angle) * radius, Math.sin(angle) * radius)
}

function buildCircuitPhases(): number[] {
  const phases = [0]
  const steps = Math.ceil(PROLOGUE_DURATION / CIRCUIT_PHASE_STEP)
  for (let index = 0; index < steps; index++) {
    const from = index * CIRCUIT_PHASE_STEP
    const to = Math.min(PROLOGUE_DURATION, from + CIRCUIT_PHASE_STEP)
    const night = prologueDayParams((from + to) / 2).kind === 'night'
    const seconds = CIRCUIT_SECONDS * (night ? NIGHT_CIRCUIT_SCALE : 1)
    phases.push(phases[index]! + (to - from) / seconds)
  }
  return phases
}

/** Integrated phase keeps position continuous when the night cadence changes. */
const CIRCUIT_PHASES = buildCircuitPhases()

function circuitPhaseAt(elapsed: number): number {
  const clamped = Math.max(0, Math.min(PROLOGUE_DURATION, elapsed))
  const frame = Math.min(Math.floor(clamped / CIRCUIT_PHASE_STEP), CIRCUIT_PHASES.length - 2)
  const fromTime = frame * CIRCUIT_PHASE_STEP
  const progress = (clamped - fromTime) / CIRCUIT_PHASE_STEP
  return lerpNumber(CIRCUIT_PHASES[frame]!, CIRCUIT_PHASES[frame + 1]!, progress)
}

function circuitPosition(
  elapsed: number,
  actor: number,
  work: GroundPoint,
): { position: GroundPoint; heading: GroundPoint; outbound: boolean } {
  const phase = circuitPhaseAt(elapsed) + actor / 6
  const swing = pingPong(phase)
  const outbound = swing > pingPong(phase - 0.001)
  const fetch = fetchPoint(actor, prologueDayParams(elapsed).starOpacity)
  return {
    position: lerpPoint(fetch, work, smooth01(swing)),
    heading: outbound ? work : fetch,
    outbound,
  }
}

const WORK_START = 1.25
const WORK_END = 9.65
const FIRE_SHIFT = 5.25
const FIRE_SHIFT_END = 7.65

function actorState(
  elapsed: number,
  frame: number,
  spec: InitialVillagerSpec,
  actor: number,
  huts: readonly { x: number; z: number }[],
  fire: { x: number; z: number },
  trees: readonly { x: number; z: number }[],
  reducedMotion: boolean,
): ActorState {
  const initial = point(spec.x, spec.z)
  if (elapsed <= WORK_START || elapsed >= PROLOGUE_DURATION) {
    return { position: initial, facing: spec.facing, pose: elapsed < 0.9 ? 'wake' : 'idle', carry: null, frame }
  }

  const hut = huts[Math.floor(actor / 2)]!
  const side = actor % 2 === 0 ? -1 : 1
  const work = workPoint(hut, side, -1.3)
  const workTime = Math.min(elapsed, WORK_END)
  const circuit = circuitPosition(workTime, actor, work)
  const entry = progressBetween(elapsed, WORK_START, 2.8)
  let position = reducedMotion ? work : lerpPoint(initial, circuit.position, entry)
  let heading: { x: number; z: number } = circuit.heading
  let pose: VillagerProloguePose = 'carry'
  let carry: ActorState['carry'] = circuit.outbound && !reducedMotion ? 'wood' : null

  if (actor >= 4 && elapsed > FIRE_SHIFT && elapsed < FIRE_SHIFT_END) {
    // Work on opposite sides so the kindler and the flame share the shot.
    const stand = point(fire.x + side * 1.12, fire.z - side * 0.68)
    const toFire = progressBetween(elapsed, FIRE_SHIFT, 5.78)
      * (1 - progressBetween(elapsed, 7.24, FIRE_SHIFT_END))
    position = reducedMotion ? stand : lerpPoint(position, stand, toFire)
    heading = fire
    pose = 'idle'
    carry = elapsed < CAMPFIRE_BEATS[1] && !reducedMotion ? 'wood' : null
  }

  const chop = TREE_CHOPS.find(beat => beat.actor === actor
    && elapsed > beat.at - 0.5 && elapsed < beat.at + 0.9)
  const tree = chop && trees[chop.tree]
  if (chop && tree) {
    const stand = workPoint(tree, side, -1.05)
    const detour = progressBetween(elapsed, chop.at - 0.5, chop.at - 0.12)
      * (1 - progressBetween(elapsed, chop.at + 0.26, chop.at + 0.9))
    position = reducedMotion ? stand : lerpPoint(position, stand, detour)
    heading = tree
    pose = elapsed <= chop.at + 0.24 ? 'hammer' : 'carry'
    carry = pose === 'carry' && !reducedMotion ? 'wood' : null
  }

  const beat = PROLOGUE_CUES.find(cue => cue.actor === actor
    && cue.kind !== 'step' && cue.kind !== 'chop' && elapsed >= cue.at && elapsed < cue.at + 0.32)
  if (beat) {
    if (beat.kind === 'hammer') {
      const atWall = progressBetween(elapsed, beat.at, beat.at + 0.08)
        * (1 - progressBetween(elapsed, beat.at + 0.24, beat.at + 0.32))
      if (!reducedMotion) position = lerpPoint(position, work, atWall)
      heading = hut
      pose = 'hammer'
    } else {
      heading = fire
      pose = beat.kind === 'ignite' ? 'kneel' : 'place'
    }
    carry = null
  }

  if (elapsed > WORK_END) {
    const rest = progressBetween(elapsed, WORK_END, PROLOGUE_DURATION)
    position = reducedMotion ? initial : lerpPoint(position, initial, rest)
    heading = point(position.x + Math.sin(spec.facing), position.z + Math.cos(spec.facing))
    pose = 'idle'
    carry = null
  }
  return { position, facing: facing(position, heading), pose, carry, frame }
}

const TITLE_CAMERA: CameraPose = {
  position: { x: 14, y: 11, z: 39 },
  target: { x: 0, y: -3.55, z: 0 },
}
const BUILD_CAMERA: CameraPose = {
  position: { x: 10, y: 9.6, z: 15.5 },
  target: { x: -0.8, y: 2.65, z: 1 },
}
const FIRE_CAMERA: CameraPose = {
  position: { x: 10.3, y: 6.2, z: 8.5 },
  target: { x: 0, y: 2.5, z: 0 },
}

function blendVec(from: Vec3, to: Vec3, t: number): Vec3 {
  return { x: lerpNumber(from.x, to.x, t), y: lerpNumber(from.y, to.y, t), z: lerpNumber(from.z, to.z, t) }
}

function cameraAt(
  elapsed: number, reducedMotion: boolean, framing?: Pick<IslandFraming, 'home' | 'distanceScale'>,
): CameraPose {
  const home = framing?.home ?? CAMERA_HOME
  if (reducedMotion || elapsed >= PROLOGUE_DURATION) return home
  const scale = framing?.distanceScale ?? 1
  const shots = [
    [TITLE_HOLD, TITLE_CAMERA], [3.25, BUILD_CAMERA], [4.65, BUILD_CAMERA],
    [6.55, FIRE_CAMERA], [PROLOGUE_PULLBACK_START, FIRE_CAMERA], [PROLOGUE_DURATION, home],
  ] as const
  for (let index = 1; index < shots.length; index++) {
    const [to, end] = shots[index]!
    if (elapsed > to) continue
    const [from, start] = shots[index - 1]!
    const t = progressBetween(elapsed, from, to)
    const target = blendVec(start.target, end.target, t)
    const startPosition = blendVec(start.target, start.position, scale)
    const endPosition = end === home ? end.position : blendVec(end.target, end.position, scale)
    return { target, position: blendVec(startPosition, endPosition, t) }
  }
  return home
}

export function prologueStateAt(
  elapsed: number,
  blueprint: InitialWorldBlueprint,
  reducedMotion = false,
  framing?: Pick<IslandFraming, 'home' | 'distanceScale'>,
): PrologueState {
  const clamped = Math.max(0, Math.min(PROLOGUE_DURATION, elapsed))
  const frame = Math.floor(clamped * FPS)
  const huts = blueprint.props.filter(prop => prop.kind === 'hut' && prop.state === 'built')
  const fire = blueprint.props.find(prop => prop.kind === 'campfire')
  const treeProps = blueprint.props.filter(prop => prop.kind === 'tree')
  if (huts.length !== 3 || !fire) throw new Error('Initial blueprint must contain three built huts and one campfire')

  const hutStages: readonly [number, number, number] = [
    hutGrowth(clamped, 0),
    hutGrowth(clamped, 1),
    hutGrowth(clamped, 2),
  ]
  const campfireStage = CAMPFIRE_BEATS.filter(at => at <= clamped).length
  const campfireProgress = clamped >= CAMPFIRE_IGNITE ? 1 : campfireStage * 0.33

  return {
    elapsed: clamped,
    frame,
    treeGrowth: forestGrowthAt(clamped),
    treeGrowths: treeProps.map((_, tree) => treeGrowthAt(clamped, tree)),
    hutStages,
    campfireProgress,
    ignited: clamped >= CAMPFIRE_IGNITE,
    campfireBeat: clamped >= CAMPFIRE_IGNITE ? CAMPFIRE_IGNITE : CAMPFIRE_BEATS[campfireStage - 1] ?? 0,
    actorStates: blueprint.villagers.map((spec, actor) =>
      actorState(clamped, frame, spec, actor, huts, fire, treeProps, reducedMotion)),
    camera: cameraAt(clamped, reducedMotion, framing),
    day: prologueDayParams(clamped, reducedMotion),
    reducedMotion,
    finished: clamped >= PROLOGUE_DURATION,
  }
}

export function crossedPrologueCues(previous: number, current: number): PrologueCue[] {
  if (current <= previous) return []
  return PROLOGUE_CUES
    .filter(cue => previous < cue.at && cue.at <= current)
    .map(cue => ({ ...cue }))
}
