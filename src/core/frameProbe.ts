import type { WebGLRenderer } from 'three'

export function createFrameProbe(renderer: WebGLRenderer) {
  const gl = renderer.getContext()
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  const info = renderer.info
  const state = {
    renderer: gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) as string,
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
  return {
    mark(name: string) {
      state.events.push({ name, at: performance.now() })
    },
    beforeDraw() {
      info.autoReset = false
      info.reset()
      started = performance.now()
    },
    afterDraw() {
      const now = performance.now()
      state.frames.push([
        now, now - last, now - started, info.render.calls, info.render.triangles,
        info.memory.geometries, info.memory.textures, info.programs?.length ?? 0, state.links,
      ])
      last = now
    },
  }
}
