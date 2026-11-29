import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import {
  BlendFunction,
  BloomEffect,
  Effect,
  EffectComposer,
  EffectPass,
  FXAAEffect,
  HueSaturationEffect,
  RenderPass,
  TiltShiftEffect,
  VignetteEffect,
} from 'postprocessing'
import { islandFraming } from './camera/policy'
import type { DayParams } from './core/dayClock'
import { RNG } from './core/rng'
import { clayMaterial } from './fx/clayMaterial'
import { VisualQualityController } from './fx/quality'
import { FULL_SHADOW_MAP_SIZE, pixelRatioCeiling, REDUCED_SHADOW_MAP_SIZE, ResolutionScale } from './fx/resolution'
import { wobble } from './fx/wobble'
import { PALETTE } from './ui/tokens'

const FULL_SHADOW_RADIUS = 5
const REDUCED_SHADOW_RADIUS = 2

const heldNoiseFragment = `
uniform float seed;

float heldRand(vec2 p) {
  vec2 wrapped = mod(p + vec2(seed * 17.0, seed * 31.0), 289.0);
  return fract(sin(dot(wrapped, vec2(12.9898, 78.233))) * 43758.5453);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  float noise = heldRand(uv * 2048.0);
  float filmGrain = 0.5 + (noise - 0.5) * 0.15;
  outputColor = vec4(vec3(filmGrain), inputColor.a);
}
`

class HeldNoiseEffect extends Effect {
  private readonly seedUniform: THREE.Uniform<number>

  constructor() {
    const seedUniform = new THREE.Uniform(0)
    super('HeldNoiseEffect', heldNoiseFragment, {
      blendFunction: BlendFunction.SOFT_LIGHT,
      uniforms: new Map([['seed', seedUniform]]),
    })
    this.seedUniform = seedUniform
  }

  set seed(value: number) {
    this.seedUniform.value = value
  }
}

/**
 * Caps scene radiance before any other effect runs. A light sitting inside a
 * flame can push pixels into the hundreds; the half-precision effect shaders
 * then overflow to Inf/NaN and the grain blend paints them cyan.
 */
class HdrClampEffect extends Effect {
  constructor(ceiling: number) {
    super('HdrClampEffect', `
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  outputColor = vec4(min(inputColor.rgb, vec3(${ceiling.toFixed(1)})), inputColor.a);
}
`)
  }
}

class CameraTiltShift extends TiltShiftEffect {
  override update(renderer: THREE.WebGLRenderer, input: THREE.WebGLRenderTarget, dt: number): void {
    // At close orbit distances the blend opacity is exactly zero.
    if (this.blendMode.opacity.value > 0) super.update(renderer, input, dt)
  }
}

function createSky(): { texture: THREE.CanvasTexture; redraw(high: string, low: string): void } {
  const canvas = document.createElement('canvas')
  canvas.width = 2
  canvas.height = 256
  const context = canvas.getContext('2d')!
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const redraw = (high: string, low: string): void => {
    const gradient = context.createLinearGradient(0, 0, 0, canvas.height)
    gradient.addColorStop(0, high)
    gradient.addColorStop(1, low)
    context.fillStyle = gradient
    context.fillRect(0, 0, canvas.width, canvas.height)
    texture.needsUpdate = true
  }
  redraw(PALETTE.skyHigh, PALETTE.skyLow)
  return { texture, redraw }
}

type SceneOptions = {
  lowFx: boolean
  reducedMotion(): boolean
}

export function createScene(options: SceneOptions) {
  const renderer = new THREE.WebGLRenderer({ antialias: !options.lowFx })
  const supportsEnhanced = () => renderer.extensions.has('EXT_color_buffer_float')
  let lowFx = options.lowFx || !supportsEnhanced()

  const resolutionCeiling = () => pixelRatioCeiling(devicePixelRatio, lowFx)
  let resolution: ResolutionScale | null = null
  let lastFrame: number | undefined
  renderer.setPixelRatio(resolutionCeiling())
  renderer.setSize(innerWidth, innerHeight)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.shadowMap.enabled = true
  document.getElementById('app')!.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  const sky = createSky()
  scene.background = sky.texture

  const stageRoot = new THREE.Group()
  stageRoot.name = 'island-stage'
  scene.add(stageRoot)

  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 200)
  let framing = islandFraming(innerWidth, innerHeight, 0, 0)
  let homeFramingProgress = 1
  let tray: HTMLElement | null = null
  function applyLens(): void {
    const { introLens, homeLens } = framing
    camera.fov = THREE.MathUtils.lerp(introLens.fov, homeLens.fov, homeFramingProgress)
    const offsetY = THREE.MathUtils.lerp(introLens.offsetY, homeLens.offsetY, homeFramingProgress)
    camera.setViewOffset(innerWidth, innerHeight, 0, offsetY, innerWidth, innerHeight)
  }
  function setHomeFramingProgress(progress: number): void {
    if (progress === homeFramingProgress) return
    homeFramingProgress = progress
    applyLens()
  }
  function frameIsland(controls: HTMLElement | null = tray): void {
    tray = controls
    const bottomInset = tray ? tray.offsetHeight + parseFloat(getComputedStyle(tray).bottom) + 8 : 0
    // Reserve the top controls and the space immediately above the tray.
    framing = islandFraming(innerWidth, innerHeight, 64, bottomInset)
    applyLens()
  }
  frameIsland()
  camera.position.copy(framing.home.position)
  const homeTarget = framing.home.target
  camera.lookAt(homeTarget.x, homeTarget.y, homeTarget.z)

  const cloudGroup = new THREE.Group()
  const cloudMaterial = clayMaterial(PALETTE.cloud, { flat: true })
  const cloudRng = new RNG(31)
  const clouds: THREE.Mesh[] = []
  const cloudCasters: THREE.Mesh[] = []
  let cloudsCastShadows = !lowFx
  const addCloud = (angle: number, radius: number, y: number, scale: number, castShadow: boolean): void => {
    const pieces = cloudRng.int(3, 5)
    const geometryParts: THREE.BufferGeometry[] = []
    for (let j = 0; j < pieces; j++) {
      const puffRadius = cloudRng.range(0.8, 1.5)
      const geometry = wobble(new THREE.SphereGeometry(puffRadius, 16, 12), cloudRng, 0.1)
      const x = (j - (pieces - 1) * 0.5) * cloudRng.range(1, 1.5)
      const y = cloudRng.range(-0.35, 0.45)
      const z = cloudRng.range(-0.7, 0.7)
      geometry.scale(1, cloudRng.range(0.65, 0.9), 1)
      geometry.translate(x, y, z)
      geometryParts.push(geometry)
    }
    // Each cloud drifts as a unit, and all of its puffs use the same material.
    const cloud = new THREE.Mesh(mergeGeometries(geometryParts), cloudMaterial)
    for (const geometry of geometryParts) geometry.dispose()
    cloud.castShadow = cloudsCastShadows && castShadow
    if (castShadow) cloudCasters.push(cloud)
    cloud.scale.setScalar(scale)
    cloud.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius)
    cloud.rotation.y = -angle
    cloud.userData.baseY = cloud.position.y
    cloud.userData.phase = cloudRng.range(0, Math.PI * 2)
    clouds.push(cloud)
    cloudGroup.add(cloud)
  }
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2 + cloudRng.range(-0.3, 0.3)
    addCloud(angle, cloudRng.range(24, 32), cloudRng.range(5, 8), 1, true)
  }
  // A lower deck drifting beneath the island: the camera looks down, so these
  // are what sell "floating" in a wide shot.
  for (let i = 0; i < 7; i++) {
    const angle = (i / 7) * Math.PI * 2 + 0.4 + cloudRng.range(-0.25, 0.25)
    addCloud(angle, cloudRng.range(20, 30), cloudRng.range(-16, -9), cloudRng.range(1.5, 2.3), false)
  }
  scene.add(cloudGroup)

  const key = new THREE.DirectionalLight(PALETTE.keyLight, 3.2)
  key.position.set(18, 24, 10)
  key.castShadow = true
  key.shadow.mapSize.setScalar(FULL_SHADOW_MAP_SIZE)
  key.shadow.radius = FULL_SHADOW_RADIUS
  key.shadow.blurSamples = 16
  key.shadow.camera.left = -18
  key.shadow.camera.right = 18
  key.shadow.camera.top = 18
  key.shadow.camera.bottom = -18
  key.shadow.bias = 0
  const fill = new THREE.HemisphereLight(PALETTE.fillSky, PALETTE.fillGround, 1.1)
  scene.add(key, fill)

  let composer: EffectComposer | null = null
  let tilt: TiltShiftEffect | null = null
  let grain: HeldNoiseEffect | null = null

  function discardComposer(): void {
    composer?.dispose()
    composer = null
    renderer.setRenderTarget(null)
    renderer.autoClear = true
  }

  function useReducedRendering(): void {
    lowFx = true
    key.shadow.dispose()
    key.shadow.map = null
    key.shadow.mapPass = null
    renderer.shadowMap.type = THREE.PCFShadowMap
    key.shadow.mapSize.setScalar(REDUCED_SHADOW_MAP_SIZE)
    key.shadow.radius = REDUCED_SHADOW_RADIUS
    // Enhanced's offscreen scene pass already skips the canvas ACES curve.
    renderer.toneMapping = THREE.NoToneMapping
    renderer.setPixelRatio(resolutionCeiling())
    if (resolution) startResolutionScaling(resolution.refreshInterval)
    try {
      composer = new EffectComposer(renderer, { frameBufferType: THREE.UnsignedByteType })
      composer.addPass(new RenderPass(scene, camera))
      composer.addPass(new EffectPass(camera,
        new FXAAEffect(),
        new VignetteEffect({ darkness: 0.5, offset: 0.32 }),
        new HueSaturationEffect({ saturation: 0.14 }),
      ))
    } catch (error) {
      discardComposer()
      console.warn('Clay Island could not start the reduced post-processing pass', error)
    }
  }

  if (lowFx) {
    useReducedRendering()
  } else {
    renderer.shadowMap.type = THREE.VSMShadowMap
    try {
      // Half-float buffers give bloom room above 1.0 before tone mapping.
      composer = new EffectComposer(renderer, {
        frameBufferType: THREE.HalfFloatType,
        multisampling: Math.min(4, renderer.capabilities.maxSamples),
      })
      // Only the geometry pass needs multisampled color and depth. The HDR
      // clamp writes a fullscreen triangle to the other buffer.
      composer.inputBuffer.resolveDepthBuffer = false
      composer.outputBuffer.samples = 0
      composer.outputBuffer.depthBuffer = false
      composer.addPass(new RenderPass(scene, camera))
      composer.addPass(new EffectPass(camera, new HdrClampEffect(4)))
      const bloom = new BloomEffect({
        mipmapBlur: true,
        luminanceThreshold: 1.05,
        luminanceSmoothing: 0.35,
        intensity: 1.15,
        radius: 0.7,
      })
      tilt = new CameraTiltShift({ focusArea: 0.5, feather: 0.32 })
      tilt.blendMode.opacity.value = 0.32
      const vignette = new VignetteEffect({ darkness: 0.5, offset: 0.32 })
      grain = new HeldNoiseEffect()
      grain.blendMode.opacity.value = 0.08
      const grade = new HueSaturationEffect({ saturation: 0.14 })
      composer.addPass(new EffectPass(camera, bloom, tilt, vignette, grain, grade))
    } catch (error) {
      discardComposer()
      useReducedRendering()
      console.warn('Clay Island switched to reduced rendering', error)
    }
  }

  // Three specializes programs by the number of visible lights. Keep a slot
  // for the prologue campfire. Gameplay can also have three fires, two impact
  // flashes and the fireworks light in view at once.
  const spareLights = new THREE.Group()
  for (let i = 0; i < 6; i++) {
    const light = new THREE.PointLight(0xffffff, 0, 1)
    light.position.y = 1000
    spareLights.add(light)
  }
  spareLights.visible = false
  scene.add(spareLights)

  function setPointLightBudget(gameplayLighting: boolean): void {
    spareLights.visible = false
    let activeLights = 0
    scene.traverseVisible(object => {
      if (object instanceof THREE.PointLight && object.layers.test(camera.layers)) activeLights++
    })
    const budget = gameplayLighting ? (lowFx ? 4 : spareLights.children.length) : 1
    for (const [index, light] of spareLights.children.entries()) {
      light.visible = index < budget - activeLights
    }
    spareLights.visible = activeLights < budget
  }

  let previousGameplayLighting = false
  function draw(gameplayLighting: boolean): void {
    const gl = renderer.getContext()
    if (gl.isContextLost()) throw new Error('WebGL context lost')
    setPointLightBudget(gameplayLighting)
    if (gameplayLighting !== previousGameplayLighting) {
      // Three refreshes the background program when the sky texture changes.
      // Do that on the handoff frame, with the new light count.
      sky.texture.needsUpdate = true
      previousGameplayLighting = gameplayLighting
    }
    if (composer) {
      try {
        composer.render()
        return
      } catch (error) {
        if (gl.isContextLost()) throw error
        discardComposer()
        if (!lowFx) {
          useReducedRendering()
          console.warn('Clay Island switched to reduced rendering', error)
          draw(gameplayLighting)
          return
        }
        console.warn('Clay Island could not draw the reduced post-processing pass', error)
      }
    }
    renderer.render(scene, camera)
  }

  function warmShaders(object: THREE.Object3D, duringPrologue = false): void {
    if (duringPrologue) setPointLightBudget(true)
    const previousTarget = renderer.getRenderTarget()
    renderer.setRenderTarget(composer?.inputBuffer ?? null)
    try {
      renderer.compile(object, camera, scene)
    } finally {
      renderer.setRenderTarget(previousTarget)
      if (duringPrologue) setPointLightBudget(false)
    }
  }

  function warmRestoredStoneShadows(stones: THREE.Object3D | undefined): void {
    if (!lowFx || !stones) return
    // Three builds depth programs during shadow draws. Warm the stone variant
    // offscreen so the restored frame keeps the campfire's normal shadow.
    const target = new THREE.WebGLRenderTarget(1, 1)
    const previousTarget = renderer.getRenderTarget()
    const castShadow = stones.castShadow
    try {
      stones.castShadow = true
      renderer.setRenderTarget(target)
      renderer.render(scene, camera)
    } finally {
      stones.castShadow = castShadow
      renderer.setRenderTarget(previousTarget)
      target.dispose()
    }
  }

  function resizeEffects(width: number, height: number): void {
    composer?.setSize(width, height)
  }

  function startResolutionScaling(refreshInterval: number | null): void {
    // Without a usable cadence sample, judge frames against 60 fps.
    resolution = new ResolutionScale(refreshInterval ?? 1000 / 60, lowFx, resolutionCeiling())
    lastFrame = undefined
  }
  function pauseResolution(): void {
    resolution?.resetWindow()
    lastFrame = undefined
  }
  function scaledPixelRatio(): number {
    const ceiling = resolutionCeiling()
    resolution?.setCeiling(ceiling)
    return ceiling * (resolution?.ratio ?? 1)
  }
  function updateResolution(timestamp: number): void {
    if (!resolution || renderer.getContext().isContextLost()) return
    const ceiling = resolutionCeiling()
    resolution.setCeiling(ceiling)
    if (lastFrame !== undefined) resolution.sample(timestamp - lastFrame)
    lastFrame = timestamp

    const ratio = ceiling * resolution.ratio
    if (ratio !== renderer.getPixelRatio()) {
      renderer.setPixelRatio(ratio)
      resizeEffects(innerWidth, innerHeight)
    } else {
      const size = resolution.shadowMapSize
      const shadow = key.shadow
      if (size === shadow.mapSize.x) return
      shadow.mapSize.setScalar(size)
      shadow.radius = lowFx ? REDUCED_SHADOW_RADIUS * size / REDUCED_SHADOW_MAP_SIZE
        : FULL_SHADOW_RADIUS * size / FULL_SHADOW_MAP_SIZE
      // Three reallocates both targets on the next shadow pass, before drawing the scene.
      shadow.map?.setSize(size, size)
      shadow.mapPass?.setSize(size, size)
    }
    // Ignore the frame interval that crosses a target reallocation.
    pauseResolution()
  }

  const quality = new VisualQualityController(tilt, grain, lowFx)

  let elapsed = 0

  /**
   * `driftScale` speeds cloud travel without touching the island's own bob. The
   * prologue time-lapse runs it high so daylight has visible motion instead of
   * reading as a held blue plate; gameplay leaves it at 1.
   */
  function updateSky(dt: number, driftScale = 1): void {
    elapsed += dt
    const reduced = options.reducedMotion()

    if (!reduced) cloudGroup.rotation.y += dt * 0.01 * driftScale
    for (const cloud of clouds) {
      const bob = reduced ? 0 : Math.sin(elapsed * 0.22 + cloud.userData.phase) * 0.25
      cloud.position.y = cloud.userData.baseY + bob
    }
    stageRoot.position.y = reduced ? 0 : Math.sin(elapsed * 0.15) * 0.3
  }

  let skyRedrawCooldown = 0
  let lastSkyHigh: string = PALETTE.skyHigh
  let lastSkyLow: string = PALETTE.skyLow

  function applyDay(params: DayParams, dt: number, forceSky = false): void {
    key.color.set(params.keyColor)
    key.intensity = params.keyIntensity
    key.position.set(params.keyX, params.keyY, params.keyZ)
    // At low sun angles, the distant puffs cast hollow rings across the meadow.
    const castCloudShadows = !lowFx && params.keyY >= Math.hypot(params.keyX, params.keyZ)
    if (castCloudShadows !== cloudsCastShadows) {
      cloudsCastShadows = castCloudShadows
      for (const puff of cloudCasters) puff.castShadow = castCloudShadows
    }
    fill.color.set(params.fillSky)
    fill.groundColor.set(params.fillGround)
    fill.intensity = params.fillIntensity
    cloudMaterial.color.set(params.cloudTint)

    skyRedrawCooldown -= dt
    const skyChanged = params.skyHigh !== lastSkyHigh || params.skyLow !== lastSkyLow
    if (forceSky || (skyRedrawCooldown <= 0 && skyChanged)) {
      skyRedrawCooldown = 0.25
      lastSkyHigh = params.skyHigh
      lastSkyLow = params.skyLow
      sky.redraw(params.skyHigh, params.skyLow)
    }
  }

  function resize(): void {
    frameIsland()
    pauseResolution()
    renderer.setDrawingBufferSize(innerWidth, innerHeight, scaledPixelRatio())
    renderer.domElement.style.width = `${innerWidth}px`
    renderer.domElement.style.height = `${innerHeight}px`
    resizeEffects(innerWidth, innerHeight)
  }

  return {
    scene, stageRoot, camera, renderer, updateSky, applyDay, quality, draw, resize, resizeEffects, lowFx,
    frameIsland, setHomeFramingProgress, getFraming: () => framing, warmShaders, warmRestoredStoneShadows,
    startResolutionScaling, pauseResolution, updateResolution,
    canResumeRendering: () => lowFx || supportsEnhanced(),
    getShadowMapSize: () => renderer.shadowMap.enabled ? key.shadow.map?.width ?? 0 : 0,
  }
}
