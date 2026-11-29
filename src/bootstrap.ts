import { detectRefreshInterval } from './fx/resolution'
import { showRenderStatus } from './ui/renderStatus'

document.getElementById('renderer-reload')?.addEventListener('click', () => location.reload())

// Measure before the game submits any WebGL work, including on slow GPUs.
const displayInterval = new Promise<number | null>(resolve => {
  const intervals: number[] = []
  let previous: number | undefined
  function sample(timestamp: number): void {
    if (document.hidden) {
      intervals.length = 0
      previous = undefined
    } else {
      if (previous !== undefined) intervals.push(timestamp - previous)
      previous = timestamp
      if (intervals.length === 12) {
        resolve(detectRefreshInterval(intervals))
        return
      }
    }
    requestAnimationFrame(sample)
  }
  requestAnimationFrame(sample)
})

void import('./main').then(game => game.startGame(displayInterval)).catch((error: unknown) => {
  document.getElementById('ui')?.setAttribute('inert', '')
  showRenderStatus('unavailable')
  console.error('Clay Island startup failed', error)
})
