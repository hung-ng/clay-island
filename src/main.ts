import * as THREE from 'three'
import { Sfx } from './audio/sfx'
import { CameraController } from './camera/controller'
import {
  CELEBRATION_ACTS,
  CELEBRATION_INTRO_LOCK_SECONDS,
  CELEBRATION_TARGET_LIFT,
  celebrationActPose,
  type CameraPose,
} from './camera/policy'
import { CelebrationDirector } from './celebration/director'
import { CelebrationFireworks } from './celebration/fireworks'
import {
  CELEBRATION_NIGHT_GLIDE_SECONDS,
  shouldRequestAutomaticCelebration,
} from './celebration/state'
import {
  canArmPower,
  initialAppFlow,
  simulatesGameplay,
  transitionAppFlow,
} from './core/appFlow'
import { createBackgroundTicker } from './core/backgroundTicker'
import { DayClock, GOLDEN_T, sampleAt } from './core/dayClock'
import { createFrameProbe, exposeSessionProbe } from './perf/frameProbe'
import { GameLoop, QuantizedClock } from './core/loop'
import { Preferences } from './core/preferences'
import { RNG } from './core/rng'
import { Journal, MOMENTS } from './discovery/moments'
import { NightSky } from './fx/nightSky'
import { ParticleBurst } from './fx/particles'
import { flash, Shake } from './fx/shake'
import { DragTargeting } from './powers/drag'
import { Lightning } from './powers/lightning'
import { Meteor } from './powers/meteor'
import { Nudge } from './powers/nudge'
import { PowerManager } from './powers/power'
import { Rain } from './powers/rain'
import { Wind } from './powers/wind'
import { PrologueDirector } from './prologue/prologue'
import { createScene } from './scene'
import { createJournalUI, type JournalUI } from './ui/journal'
import {
  createPhotoAnnouncer,
  createPhotoCapture,
  createPhotoPreview,
  downloadBlob,
  type PhotoCanvas,
  type PhotoPreviewUI,
} from './ui/photo'
import { createSettingsUI, type SettingsUI } from './ui/settings'
import { createTitleUI } from './ui/title'
import { showRenderStatus } from './ui/renderStatus'
import { PALETTE, TIMING } from './ui/tokens'
import { createTray, POWER_IDS } from './ui/tray'
import { createInitialWorldBlueprint } from './world/blueprint'
import { buildInitialWorld } from './world/initial'

const ui = document.getElementById('ui')!
let storage: Storage | null = null
try { storage = localStorage } catch { /* Persistence is optional. */ }

const systemReducedMotion = typeof matchMedia === 'function'
  && matchMedia('(prefers-reduced-motion: reduce)').matches
const preferences = new Preferences(storage, location.search, systemReducedMotion)
const reducedMotion = (): boolean => preferences.snapshot.reducedMotion
document.documentElement.dataset.reducedMotion = String(reducedMotion())
const startup = preferences.snapshot
const blueprint = createInitialWorldBlueprint(7)
const sceneBundle = createScene({ lowFx: startup.lowFx, reducedMotion })
const {
  scene,
  stageRoot,
  camera,
  renderer,
  updateSky,
  applyDay,
  quality,
  draw: drawScene,
  resize,
  resizeEffects,
  lowFx,
  frameIsland,
  setHomeFramingProgress,
  getFraming,
} = sceneBundle
const frameProbe = import.meta.env.MODE === 'performance' ? createFrameProbe(renderer) : null
const groundProbe = new THREE.Vector3()
const cameraController = new CameraController({
  camera,
  dom: renderer.domElement,
  autoRotate: startup.autoRotate,
  reducedMotion,
  homePose: () => getFraming().home,
  // Ignores the stage's slow bob so the target does not breathe with it.
  groundHeight: (x, z) => {
    groundProbe.set(x, 0, z).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -stageRoot.rotation.y)
    return island.sampleHeight(groundProbe.x, groundProbe.z)
  },
})
const dayClock = new DayClock(reducedMotion, GOLDEN_T, startup.dayCount)
dayClock.onDayWrap = day => preferences.setDayCount(day)
dayClock.setMode(
  startup.timeOfDay,
  startup.timeOfDay === 'day' ? 'backward' : 'forward',
)
const canonicalDay = sampleAt(GOLDEN_T)
const nightSky = new NightSky(scene, stageRoot, lowFx)
let lastDayKind = dayClock.kind
let forceSkyRedraw = true

const gameplay = buildInitialWorld(blueprint, lowFx, reducedMotion)
const { island, world } = gameplay
if (frameProbe) exposeSessionProbe(world, lowFx)
stageRoot.add(island.group)
if (frameProbe) world.bus.on(event => {
  if (event.type === 'power:impact' || event.type === 'power:anticipate') {
    frameProbe.mark(`${event.power}:${event.type}`)
  }
})
island.group.visible = false
const draw = (): void => drawScene(island.group.visible)

let flow = initialAppFlow()
let director: PrologueDirector | null = null
let handoff: 'final-prologue-frame' | 'swap-next-frame' | 'frozen-gameplay-frame' | null = null

type ReplayRestore = {
  camera: CameraPose
  stagePosition: THREE.Vector3
  stageRotation: THREE.Euler
}

let replayRestore: ReplayRestore | null = null

const rng = new RNG(7)
const fireRng = new RNG(13)
const particles = new ParticleBurst(stageRoot)
world.setChipFx((x, z) => particles.burst({
  x,
  y: island.sampleHeight(x, z) + 0.8,
  z,
  n: 8,
  color: PALETTE.bark,
  speed: 2.4,
  gravity: 9,
  life: 0.5,
  size: 0.6,
}))
const sparks = lowFx ? null : new ParticleBurst(stageRoot, 360, 97, { glow: 2.8, radius: 0.08 })
const shake = new Shake(reducedMotion)
const meteor = new Meteor(camera)
const lightning = new Lightning()
const wind = new Wind()
const nudge = new Nudge()
const rain = new Rain()
const powers = new PowerManager([meteor, lightning, rain, nudge, wind], {
  world,
  island,
  scene,
  fx: {
    particles,
    ...(sparks ? { sparks } : {}),
    shake,
    flash: (color, seconds) => flash(color, seconds, reducedMotion()),
  },
  bus: world.bus,
  rng,
  lowFx,
  reducedMotion,
})
const targeting = new DragTargeting(renderer.domElement, camera, island, world, (power, x, z) => {
  if (controlsAvailable() && !celebration?.active && powers.cast(power, x, z)) {
    preferences.recordCast()
    targeting.setTeaching(false)
  }
}, (active) => {
  if (active) cameraController.lock('targeting')
  else cameraController.unlock('targeting')
})
type Modal = 'journal' | 'settings' | 'photo'

let rendererState: 'loading' | 'ready' | 'lost' | 'restoring' | 'unavailable' = 'loading'
let modalOwner: Modal | null = null
let journalUI: JournalUI | null = null
let celebration: CelebrationDirector | null = null
const controlsAvailable = (): boolean => (
  rendererState === 'ready' && canArmPower(flow, modalOwner !== null)
)

function setModalOpen(modal: Modal, open: boolean): void {
  sceneBundle.pauseResolution()
  if (open) {
    modalOwner = modal
    targeting.cancel(false)
    cameraController.lock(modal)
  } else {
    if (modalOwner === modal) modalOwner = null
    cameraController.unlock(modal)
  }
  syncCastHint()
  tray.setPhotoEnabled(controlsAvailable())
}
const tray = createTray(ui, {
  onPhoto: takePhoto,
  onArm: power => {
    if (!controlsAvailable() || celebration?.active || !powers.ready(power)) return false
    targeting.arm(power)
    return true
  },
  cooldowns: () => ({
    meteor: powers.cooldown01('meteor'),
    lightning: powers.cooldown01('lightning'),
    rain: powers.cooldown01('rain'),
    nudge: powers.cooldown01('nudge'),
    wind: powers.cooldown01('wind'),
  }),
})
frameIsland(tray.element)
addEventListener('resize', () => {
  const previousHome = getFraming().home
  resize()
  if (simulatesGameplay(flow) || handoff !== null) {
    shake.beginFrame(camera)
    cameraController.refreshHome(previousHome)
  }
})
document.addEventListener('keydown', event => {
  if (!controlsAvailable() || event.defaultPrevented || event.isComposing
    || event.altKey || event.ctrlKey || event.metaKey) return
  if (event.target instanceof HTMLElement && (
    event.target.isContentEditable || event.target.closest('input, textarea, select, [role="textbox"]')
  )) return

  targeting.handleKey(event)
  if (!event.defaultPrevented) tray.handleKey(event)
})

const sfx = new Sfx({ storage })
sfx.prepare()
const soundGesture = new AbortController()
const unlockSound = (event: Event): void => {
  if (!event.isTrusted) return
  void sfx.unlock().then(running => {
    if (running) soundGesture.abort()
  })
}
for (const event of ['pointerup', 'keydown', 'click']) {
  document.addEventListener(event, unlockSound, { capture: true, signal: soundGesture.signal })
}
sfx.attach(world.bus)
world.setStepFoley(() => sfx.step())

const photoAnnounce = createPhotoAnnouncer(ui)
const createPhotoCanvas = (width: number, height: number): PhotoCanvas => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas as unknown as PhotoCanvas
}
const photoPreview: PhotoPreviewUI = createPhotoPreview(ui, {
  reducedMotion,
  createCanvas: createPhotoCanvas,
  download: downloadBlob,
  announce: photoAnnounce,
  onOpenChange: open => setModalOpen('photo', open),
})
const photoCapture = createPhotoCapture({
  renderer: {
    canvas: renderer.domElement,
    size: () => {
      const size = renderer.getSize(new THREE.Vector2())
      return { width: size.x, height: size.y }
    },
    pixelRatio: () => renderer.getPixelRatio(),
    setDrawingBufferSize: (width, height, ratio) => renderer.setDrawingBufferSize(width, height, ratio),
    maxCaptureSize: () => {
      const gl = renderer.getContext()
      return Math.min(renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))
    },
  },
  composer: { setSize: resizeEffects },
  renderFrame: draw,
  day: () => dayClock.day,
  kind: () => dayClock.kind,
  createCanvas: createPhotoCanvas,
  openPreview: photo => photoPreview.open(photo),
  announce: photoAnnounce,
  onCaptured: () => {
    sfx.shutter()
    if (!reducedMotion()) flash(PALETTE.cloud, 0.24, false)
  },
})
function takePhoto(): void {
  if (!controlsAvailable()) return
  sceneBundle.pauseResolution()
  photoCapture.capture()
}

const journal = new Journal(storage)
let settingsUI: SettingsUI | null = null
journalUI = createJournalUI(ui, journal, {
  lowFx,
  reducedMotion,
  onOpenChange: open => setModalOpen('journal', open),
  onCelebrate: () => { celebration?.request() },
})
settingsUI = createSettingsUI(ui, {
  muted: sfx.muted,
  quality: lowFx ? 'reduced' : 'enhanced',
  forcedLowFx: startup.forcedLowFx || (lowFx && !startup.lowFx),
  autoRotate: startup.autoRotate,
  reducedMotion: reducedMotion(),
  timeOfDay: startup.timeOfDay,
  reducedMotionActive: reducedMotion,
  onOpenChange: open => setModalOpen('settings', open),
  onSoundChange(muted) {
    sfx.setMuted(muted)
    settingsUI?.setMuted(sfx.muted)
  },
  onQualityChange(nextQuality, reportFailure) {
    if (preferences.setQuality(nextQuality)) location.reload()
    else reportFailure()
  },
  onAutoRotateChange(on) {
    preferences.setAutoRotate(on)
    cameraController.setAutoRotate(on)
    settingsUI?.setAutoRotate(on)
  },
  onReducedMotionChange(on) {
    preferences.setReducedMotion(on)
    document.documentElement.dataset.reducedMotion = String(reducedMotion())
    settingsUI?.setReducedMotion(reducedMotion())
  },
  onTimeOfDayChange(mode) {
    preferences.setTimeOfDay(mode)
    dayClock.setMode(mode)
    dayClock.tick(0)
    forceSkyRedraw = true
    settingsUI?.setTimeOfDay(mode)
  },
  onResetCamera() {
    settingsUI?.close()
    cameraController.reset()
  },
  onReplayIntro() { beginSettingsReplay() },
})
function setGameplayControls(visible: boolean): void {
  tray.element.classList.toggle('gameplay-hidden', !visible)
  tray.element.inert = !visible
  settingsUI?.setVisible(visible)
  syncCastHint()
  tray.setPhotoEnabled(visible && controlsAvailable())
}

function syncCastHint(): void {
  targeting.setTeaching(canArmPower(flow, modalOwner !== null) && !preferences.hasCast)
}

setGameplayControls(false)
const celebrationFireworks = new CelebrationFireworks(stageRoot, {
  lowFx,
  reducedMotion,
})
let celebrationCameraRevision = 0
let celebrationDragAtStart = false
celebration = new CelebrationDirector({
  world,
  fireworks: celebrationFireworks,
  isGameplay: () => flow.phase === 'gameplay',
  toastsIdle: () => journalUI?.isToastIdle() ?? true,
  modalsClosed: () => modalOwner === null,
  powerEffectsIdle: () => !powers.effectsActive,
  reducedMotion,
  onStatusChange: status => journalUI?.setCelebrationStatus(status),
  onActiveChange: active => {
    if (active) {
      dayClock.requestHold('night', CELEBRATION_NIGHT_GLIDE_SECONDS)
      celebrationCameraRevision = cameraController.userInteractionRevision
      celebrationDragAtStart = cameraController.userInteracting
      targeting.cancel(false)
      cameraController.suppressAutoMotion('celebration')
      cameraController.setTargetLift(CELEBRATION_TARGET_LIFT)
    } else {
      dayClock.releaseHold()
      cameraController.endCelebrationIntro()
      cameraController.setTargetLift(0)
      cameraController.releaseAutoMotion('celebration')
    }
    for (const power of POWER_IDS) tray.setEnabled(power, !active)
  },
  onCameraAct: (act, centre) => {
    const spec = CELEBRATION_ACTS[act - 1]!
    const pose = celebrationActPose(act, cameraController.pose(), centre)
    if (act !== 1) cameraController.endCelebrationIntro()
    if (act === 1
      && !celebrationDragAtStart
      && cameraController.beginCelebrationIntro(
        pose,
        spec.seconds,
        CELEBRATION_INTRO_LOCK_SECONDS,
      )) {
      return
    }
    cameraController.suggestPose(pose, celebrationCameraRevision, spec.seconds)
  },
  onSound: cue => sfx.celebration(cue),
})
tray.setJournalCount(journal.count())
world.bus.on((event) => {
  if ((event.type === 'power:anticipate' || event.type === 'power:impact') && event.power === 'meteor') {
    ui.toggleAttribute('data-meteor-falling', event.type === 'power:anticipate')
  }
  const before = journal.count()
  const unlocked = journal.observe(event)
  if (!unlocked) return
  journalUI?.toast(unlocked)
  sfx.reward()
  journalUI?.setUnlocked(journal.unlocked)
  tray.setJournalCount(journal.count())
  if (shouldRequestAutomaticCelebration(before, journal.count(), MOMENTS.length)) {
    celebration?.request()
  }
})

function createDirector(generation: number): PrologueDirector {
  forceSkyRedraw = true
  return new PrologueDirector({
    blueprint,
    lowFx,
    stageRoot,
    camera: cameraController,
    getFraming,
    reducedMotion,
    onCue: cue => sfx.prologue(cue.kind),
    onFinished: () => {
      if (flow.generation !== generation || flow.phase !== 'prologue') return
      forceSkyRedraw = true
      if (flow.mode === 'replay') {
        beginReplayOutboundCover(generation)
        return
      }
      handoff = 'final-prologue-frame'
    },
  })
}

function beginSettingsReplay(): void {
  if (flow.phase !== 'gameplay') return
  celebration?.cancel()
  settingsUI?.close()
  targeting.cancel(true)

  const next = transitionAppFlow(flow, { type: 'requestReplay' })
  if (next === flow || next.phase !== 'replay-transition') return
  flow = next
  const generation = flow.generation
  replayRestore = {
    camera: cameraController.pose(),
    stagePosition: stageRoot.position.clone(),
    stageRotation: stageRoot.rotation.clone(),
  }
  setGameplayControls(false)

  titleUI.showCover(() => {
    if (
      flow.generation !== generation
      || flow.phase !== 'replay-transition'
      || flow.destination !== 'prologue'
    ) return

    island.group.visible = false
    particles.mesh.visible = false
    if (sparks) sparks.mesh.visible = false
    const prologue = transitionAppFlow(flow, { type: 'coverReady' })
    if (prologue === flow || prologue.phase !== 'prologue' || prologue.mode !== 'replay') return
    flow = prologue
    director = createDirector(flow.generation)
    titleUI.showPrologue()
  })
}

function beginReplayOutboundCover(generation: number): void {
  if (
    flow.generation !== generation
    || flow.phase !== 'prologue'
    || flow.mode !== 'replay'
  ) return

  const transition = transitionAppFlow(flow, { type: 'finishPrologue' })
  if (
    transition === flow
    || transition.phase !== 'replay-transition'
    || transition.destination !== 'gameplay'
  ) return
  flow = transition
  const outboundGeneration = flow.generation

  titleUI.showCover(() => {
    if (
      flow.generation !== outboundGeneration
      || flow.phase !== 'replay-transition'
      || flow.destination !== 'gameplay'
    ) return

    requestAnimationFrame(() => {
      if (
        flow.generation !== outboundGeneration
        || flow.phase !== 'replay-transition'
        || flow.destination !== 'gameplay'
      ) return

      const gameplayFlow = transitionAppFlow(flow, { type: 'coverReady' })
      if (gameplayFlow === flow || gameplayFlow.phase !== 'gameplay') return
      director?.dispose()
      director = null
      island.group.visible = true
      particles.mesh.visible = true
      if (sparks) sparks.mesh.visible = true
      if (replayRestore) {
        cameraController.setPose(replayRestore.camera)
        stageRoot.position.copy(replayRestore.stagePosition)
        stageRoot.rotation.copy(replayRestore.stageRotation)
      }
      flow = gameplayFlow
      forceSkyRedraw = true
      replayRestore = null
      titleUI.hide()
      setGameplayControls(true)
    })
  })
}

function skipPrologue(): void {
  if (flow.phase === 'prologue') director?.skip()
}

const titleUI = createTitleUI(ui, { reducedMotion, onSkip: skipPrologue })
director = createDirector(flow.generation)
titleUI.showPrologue()

function swapToFrozenGameplay(): boolean {
  if (!director || flow.phase !== 'prologue') return false
  director.set.group.visible = false
  island.group.visible = true
  stageRoot.rotation.set(0, blueprint.stageRotationY, 0)
  director.dispose()
  director = null
  return true
}

function finishNormalHandoff(): void {
  if (flow.phase !== 'prologue') return
  const next = transitionAppFlow(flow, { type: 'finishPrologue' })
  if (next === flow || next.phase !== 'gameplay') return
  flow = next
  titleUI.hide()
  setGameplayControls(true)
  handoff = null
}

function warmGameplayEffects(): void {
  const compile = (object: THREE.Object3D): void => {
    sceneBundle.warmShaders(object, !island.group.visible)
  }
  meteor.warmShaders(lowFx, compile)
  lightning.warmShaders(compile)
  rain.warmShaders(lowFx, compile)
  nudge.warmShaders(compile)
  nightSky.warmShaders(compile)
}

const clock = new QuantizedClock(TIMING.fps)
const loop = new GameLoop(
  (dt) => {
    if (!simulatesGameplay(flow)) return
    frameProbe?.beforeSim()
    dayClock.tick(dt)
    const dayKind = dayClock.kind
    world.dayKind = dayKind
    if (dayKind !== lastDayKind) {
      lastDayKind = dayKind
      if (dayKind === 'night') world.assignNightRoles(rng)
      world.bus.emit({ type: 'day:phase', kind: dayKind })
    }
    clock.advance(dt)
    powers.update(dt)
    world.updateFire(dt, fireRng)
    world.updateGraves(dt)
    world.updateGroundFruit(dt)
    world.relocateDrownedRuins(rng, lowFx)
    world.updateTrees(dt, clock.quantizedTime)
    for (const hut of world.huts) hut.update(dt, clock.quantizedTime)
    world.campfire.update(dt, clock.quantizedTime)
    world.updatePonds(dt, clock.quantizedTime)
    for (const villager of world.villagers) {
      villager.update(dt, clock.quantizedTime, world, island)
    }
    world.repopulate(dt, rng, lowFx)
    world.reseedForest(dt, rng, lowFx)
    frameProbe?.afterSim()
  },
  (dt, timestamp) => {
    frameProbe?.beforeRender()
    if (handoff === 'swap-next-frame' && swapToFrozenGameplay()) handoff = 'frozen-gameplay-frame'
    const frozenGameplay = handoff === 'frozen-gameplay-frame'
    const restoring = rendererState === 'restoring'

    if (flow.phase === 'prologue' && handoff === null && !document.hidden) {
      director?.update(dt)
      if (flow.phase === 'prologue' && director) titleUI.setWordmarkVisible(director.titleVisible)
    }
    setHomeFramingProgress(director?.homeFramingProgress ?? 1)

    const gameplayActive = simulatesGameplay(flow)
    if (gameplayActive) {
      meteor.updateVisuals()
      nudge.updateVisuals()
      wind.updateVisuals()
      celebration?.update(dt)
      particles.update(dt)
      sparks?.update(dt)
      for (const power of POWER_IDS) tray.setCooldown(power, powers.cooldown01(power))
      world.updateFireLights(camera.position)
    }

    if (!frozenGameplay) {
      shake.beginFrame(camera)
      cameraController.update(dt)
      shake.update(dt, camera)
    }

    const ambientDt = frozenGameplay ? 0 : dt
    const coveringGameplay = flow.phase === 'replay-transition' && flow.destination === 'prologue'
    const dayParams = gameplayActive || coveringGameplay
      ? dayClock.sample()
      : director?.dayParams() ?? canonicalDay
    applyDay(dayParams, dt, forceSkyRedraw)
    forceSkyRedraw = false
    if (gameplayActive) world.setNightLevel(dayParams.fireflyLevel)
    nightSky.setLevels(dayParams.starOpacity, dayParams.fireflyLevel)
    sfx.update(ambientDt, dayParams.fireflyLevel, gameplayActive ? world.ambientFireCount() : 0)
    nightSky.update(ambientDt, reducedMotion())
    updateSky(ambientDt, director?.cloudDrift)
    if (gameplayActive) targeting.update()
    quality.update(ambientDt, cameraController.distance(), reducedMotion())
    try {
      if (!document.hidden && rendererState === 'ready' && !frozenGameplay && modalOwner === null) {
        sceneBundle.updateResolution(timestamp)
      }
      else sceneBundle.pauseResolution()
      frameProbe?.beforeDraw()
      draw()
      frameProbe?.afterDraw(sceneBundle.getShadowMapSize())
      if (restoring) {
        const campfire = island.group.visible ? world.campfire : director?.set.campfire
        sceneBundle.warmRestoredStoneShadows(campfire?.group.getObjectByName('campfire-stones'))
        sceneBundle.warmShaders(scene, !island.group.visible)
      } else if (rendererState === 'loading' && flow.phase === 'prologue') {
        sceneBundle.warmShaders(island.group, true)
      }
      if (restoring || frozenGameplay) warmGameplayEffects()
    } catch (error) {
      if (renderer.getContext().isContextLost()) pauseRendering('lost')
      else {
        pauseRendering('unavailable')
        console.error('Clay Island rendering failed', error)
      }
      return
    }

    if (handoff === 'final-prologue-frame') handoff = 'swap-next-frame'
    else if (frozenGameplay) finishNormalHandoff()

    if (restoring || rendererState === 'loading') {
      rendererState = 'ready'
      ui.inert = false
      cameraController.unlock('renderer')
      tray.setPhotoEnabled(controlsAvailable())
      showRenderStatus('ready')
    }
  },
)
const backgroundTicker = createBackgroundTicker(() => loop.backgroundTick())

function pauseRendering(state: 'lost' | 'unavailable'): void {
  rendererState = state
  sceneBundle.pauseResolution()
  loop.stop()
  backgroundTicker.stop()
  targeting.cancel(false)
  cameraController.lock('renderer')
  tray.setPhotoEnabled(false)
  ui.inert = true
  showRenderStatus(state)
}

function syncVisibility(): void {
  sceneBundle.pauseResolution()
  world.foleyMuted = document.hidden
  if (rendererState === 'lost' || rendererState === 'unavailable') return
  if (document.hidden && simulatesGameplay(flow)) {
    loop.setBackground(true)
    backgroundTicker.start()
  } else {
    backgroundTicker.stop()
    loop.setBackground(false)
  }
}

renderer.domElement.addEventListener('webglcontextlost', event => {
  event.preventDefault()
  pauseRendering('lost')
})
renderer.domElement.addEventListener('webglcontextrestored', () => {
  if (rendererState !== 'lost') return
  if (!sceneBundle.canResumeRendering()) {
    pauseRendering('unavailable')
    return
  }
  rendererState = 'restoring'
  forceSkyRedraw = true
  loop.start()
  syncVisibility()
})
document.addEventListener('visibilitychange', syncVisibility)
export async function startGame(displayInterval: Promise<number | null>): Promise<void> {
  const interval = await displayInterval
  const fixedResolution = import.meta.env.MODE === 'performance'
    && new URLSearchParams(location.search).has('fixed-resolution')
  if (!fixedResolution) sceneBundle.startResolutionScaling(interval)
  frameProbe?.setRefreshInterval(interval)
  loop.start()
}

// Dev-only handle for scripted capture (scripts/video). Vite strips this
// block from production builds.
if (import.meta.env.DEV) {
  const projected = new THREE.Vector3()
  Object.assign(window, {
    __clay: {
      THREE,
      scene,
      stageRoot,
      camera,
      renderer,
      cameraController,
      shake,
      dayClock,
      world,
      island,
      powers,
      targeting,
      journal,
      journalUI,
      celebration,
      sfx,
      tray,
      flow: () => flow,
      skipIntro: skipPrologue,
      /** Island-local ground point to CSS pixel coordinates. */
      toScreen(x: number, z: number, lift = 0) {
        projected.set(x, island.sampleHeight(x, z) + lift, z)
        island.group.localToWorld(projected)
        projected.project(camera)
        const rect = renderer.domElement.getBoundingClientRect()
        return {
          x: rect.left + (projected.x + 1) / 2 * rect.width,
          y: rect.top + (1 - projected.y) / 2 * rect.height,
        }
      },
    },
  })
}
