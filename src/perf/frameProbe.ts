import type { WebGLRenderer } from 'three'
import { spawnVillagers } from '../villagers/villager'
import type { World } from '../world/world'
import { RNG } from '../core/rng'

export function createFrameProbe(renderer: WebGLRenderer) {
  const gl = renderer.getContext() as WebGL2RenderingContext
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  let gpuTimer = gl.getExtension('EXT_disjoint_timer_query_webgl2')
  const queries: { query: WebGLQuery; frame: number[] }[] = []
  const forceGpuSync = new URLSearchParams(location.search).has('gpu-sync')
  let query: WebGLQuery | null = null
  const state = {
    renderer: gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) as string,
    gpuTimer: Boolean(gpuTimer),
    refreshInterval: null as number | null,
    frames: [] as number[][],
    events: [] as { name: string; at: number }[],
    links: 0,
  }
  const linkProgram = gl.linkProgram.bind(gl)
  gl.linkProgram = program => {
    state.links++
    linkProgram(program)
  }
  Object.assign(window, { clayFrameProbe: state })
  let last = performance.now()
  let started = last
  let simMs = 0
  let simStarted = 0
  let renderStarted = 0
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    query = null
    queries.length = 0
    gpuTimer = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    state.gpuTimer = Boolean(gpuTimer)
    last = performance.now()
  })
  return {
    setRefreshInterval(interval: number | null) { state.refreshInterval = interval },
    mark(name: string) {
      state.events.push({ name, at: performance.now() })
    },
    beforeSim() { simStarted = performance.now() },
    afterSim() { simMs += performance.now() - simStarted },
    beforeRender() { renderStarted = performance.now() },
    beforeDraw() {
      const info = renderer.info
      info.autoReset = false
      info.reset()
      if (gpuTimer && queries.length < 8) {
        query = gl.createQuery()
        if (query) gl.beginQuery(gpuTimer.TIME_ELAPSED_EXT, query)
      }
      started = performance.now()
    },
    afterDraw(shadowMapSize: number) {
      const info = renderer.info
      if (forceGpuSync) gl.finish()
      const now = performance.now()
      const frame = [
        now, now - last, now - started, info.render.calls, info.render.triangles,
        info.memory.geometries, info.memory.textures, info.programs?.length ?? 0, state.links,
        simMs, started - renderStarted, NaN, renderer.getPixelRatio(), shadowMapSize,
      ]
      if (gpuTimer && query) {
        gl.endQuery(gpuTimer.TIME_ELAPSED_EXT)
        queries.push({ query, frame })
        query = null
      }
      if (gpuTimer) {
        const disjoint = gl.getParameter(gpuTimer.GPU_DISJOINT_EXT)
        while (queries.length > 0) {
          const next = queries[0]!
          if (!disjoint && !gl.getQueryParameter(next.query, gl.QUERY_RESULT_AVAILABLE)) break
          if (!disjoint) next.frame[11] = gl.getQueryParameter(next.query, gl.QUERY_RESULT) / 1e6
          gl.deleteQuery(next.query)
          queries.shift()
        }
      }
      state.frames.push(frame)
      simMs = 0
      last = now
    },
  }
}

export function exposeSessionProbe(world: World, lowFx: boolean): void {
  Object.assign(window, {
    claySessionProbe: {
      populate() {
        const rng = new RNG(10719)
        for (let i = world.huts.length; i < 6; i++) {
          const site = world.findBuildSite(rng)
          if (!site) throw new Error('Could not find a performance fixture hut site')
          const hut = world.foundHutAt(site.x, site.z, rng, lowFx)
          if (!hut) throw new Error('Could not place a performance fixture hut')
          hut.setProgress(1)
        }
        spawnVillagers(world, world.island, rng, 12 - world.living(), { lowFx })
      },
      snapshot: () => ({
        villagers: world.living(),
        capacity: world.capacity(),
        trees: world.trees.length,
        craters: world.island.craters.length,
        ponds: world.ponds.length,
      }),
    },
  })
}
