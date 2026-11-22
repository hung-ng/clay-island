import { showRenderStatus } from './ui/renderStatus'

document.getElementById('renderer-reload')?.addEventListener('click', () => location.reload())

void import('./main').catch((error: unknown) => {
  document.getElementById('ui')?.setAttribute('inert', '')
  showRenderStatus('unavailable')
  console.error('Clay Island startup failed', error)
})
