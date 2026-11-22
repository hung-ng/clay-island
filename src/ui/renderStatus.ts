const messages = {
  loading: 'Molding clay…',
  lost: 'The island’s graphics were interrupted. Waiting for them to recover…',
  unavailable: 'Clay Island couldn’t start its graphics. Try reloading in a browser with WebGL 2.',
  ready: '',
}

export function showRenderStatus(state: keyof typeof messages): void {
  const splash = document.getElementById('splash')!
  const message = document.getElementById('splash-message')!
  const reload = document.getElementById('renderer-reload')!
  message.textContent = messages[state]
  splash.classList.toggle('gone', state === 'ready')
  splash.inert = state === 'ready'
  reload.hidden = state !== 'lost' && state !== 'unavailable'
}
