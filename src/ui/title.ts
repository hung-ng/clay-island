import { createModalBackground } from './modal'
import wordmark from './title-wordmark.svg?raw'

export type TitleUI = {
  showPrologue(): void
  setWordmarkVisible(visible: boolean): void
  showCover(onCovered: () => void): void
  hide(): void
}

export function createTitleUI(
  ui: HTMLElement,
  handlers: { reducedMotion(): boolean; onSkip(): void },
): TitleUI {
  const layer = document.createElement('div')
  layer.id = 'title-layer'
  layer.dataset.mode = 'hidden'
  layer.setAttribute('aria-hidden', 'true')

  const plaque = document.createElement('section')
  plaque.id = 'title-plaque'
  plaque.setAttribute('aria-labelledby', 'title-heading')

  const heading = document.createElement('h1')
  heading.id = 'title-heading'
  heading.setAttribute('aria-label', 'Clay Island')
  heading.innerHTML = wordmark

  const play = document.createElement('button')
  play.id = 'intro-play'
  play.type = 'button'
  play.textContent = 'Play now'
  play.hidden = true

  plaque.append(heading)
  layer.append(plaque, play)
  ui.appendChild(layer)

  let coverTimer = 0
  const setBackgroundInert = createModalBackground(ui, layer)

  const clearCoverTimer = (): void => {
    window.clearTimeout(coverTimer)
    coverTimer = 0
  }

  const setMode = (mode: 'prologue' | 'cover' | 'hidden'): void => {
    clearCoverTimer()
    layer.dataset.mode = mode
    layer.setAttribute('aria-hidden', String(mode === 'hidden'))
    setBackgroundInert(mode !== 'hidden')
  }

  play.addEventListener('click', () => handlers.onSkip())

  function setWordmarkVisible(visible: boolean): void {
    if (plaque.hasAttribute('data-wordmark-visible') === visible) return
    plaque.toggleAttribute('data-wordmark-visible', visible)
    if (visible) plaque.removeAttribute('aria-hidden')
    else plaque.setAttribute('aria-hidden', 'true')
  }

  const api: TitleUI = {
    showPrologue() {
      setMode('prologue')
      setWordmarkVisible(true)
      play.hidden = false
    },

    setWordmarkVisible,

    showCover(onCovered) {
      setMode('cover')
      setWordmarkVisible(true)
      play.hidden = true
      coverTimer = window.setTimeout(() => {
        coverTimer = 0
        if (layer.dataset.mode === 'cover') onCovered()
      }, handlers.reducedMotion() ? 0 : 320)
    },

    hide() {
      setMode('hidden')
      play.hidden = true
    },
  }

  return api
}
