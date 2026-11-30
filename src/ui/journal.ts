import { MOMENTS, MOMENT_CHAPTERS, type Journal, type Moment, type MomentId } from '../discovery/moments'
import { createModalBackground } from './modal'

const CLOSE_MS = 180

export type CelebrationRewardStatus = 'ready' | 'queued' | 'active'

export type CelebrationRewardView = {
  hidden: boolean
  disabled: boolean
  label: string
}

export function celebrationRewardView(
  unlockedCount: number,
  status: CelebrationRewardStatus,
): CelebrationRewardView {
  if (unlockedCount < MOMENTS.length) {
    return { hidden: true, disabled: true, label: 'Celebrate Again' }
  }
  if (status === 'queued') {
    return { hidden: false, disabled: true, label: 'Celebration waiting…' }
  }
  if (status === 'active') {
    return { hidden: false, disabled: true, label: 'Celebrating…' }
  }
  return { hidden: false, disabled: false, label: 'Celebrate Again' }
}

export type JournalUIOptions = {
  lowFx: boolean
  reducedMotion(): boolean
  onOpenChange?(open: boolean): void
  onCelebrate?(): void
}

export type JournalUI = {
  toast(moment: Moment): void
  setUnlocked(unlocked: ReadonlySet<MomentId>): void
  setCelebrationStatus(status: CelebrationRewardStatus): void
  close(): void
  isOpen(): boolean
  isToastIdle(): boolean
}

export function createJournalUI(
  ui: HTMLElement,
  journal: Journal,
  options: JournalUIOptions,
): JournalUI {
  const trigger = document.querySelector<HTMLButtonElement>('#journal-btn')
  if (!trigger) throw new Error('journal button must exist before journal UI')
  trigger.setAttribute('aria-expanded', 'false')
  trigger.setAttribute('aria-controls', 'journal-dialog')

  const layer = document.createElement('div')
  layer.id = 'journal-layer'
  layer.hidden = true
  layer.inert = true
  layer.classList.toggle('lowfx', options.lowFx)

  const backdrop = document.createElement('div')
  backdrop.className = 'journal-backdrop'
  backdrop.setAttribute('aria-hidden', 'true')

  const dialog = document.createElement('section')
  dialog.id = 'journal-dialog'
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-modal', 'true')
  dialog.setAttribute('aria-labelledby', 'journal-heading')
  dialog.tabIndex = -1

  const header = document.createElement('header')
  header.className = 'journal-header'

  const heading = document.createElement('h2')
  heading.id = 'journal-heading'
  heading.textContent = 'Journal'

  const count = document.createElement('p')
  count.className = 'journal-progress'
  count.setAttribute('aria-live', 'polite')

  const progress = document.createElement('progress')
  progress.className = 'journal-meter'
  progress.max = MOMENTS.length
  progress.setAttribute('aria-hidden', 'true')

  const closeButton = document.createElement('button')
  closeButton.type = 'button'
  closeButton.className = 'journal-close'
  closeButton.textContent = '×'
  closeButton.setAttribute('aria-label', 'Close journal')

  const pages = document.createElement('div')
  pages.className = 'journal-pages'

  const grid = document.createElement('div')
  grid.className = 'moment-grid'
  grid.setAttribute('role', 'grid')
  grid.setAttribute('aria-label', 'Journal moments')

  const detail = document.createElement('div')
  detail.className = 'journal-detail'
  const detailArt = document.createElement('span')
  detailArt.className = 'journal-stamp'
  detailArt.setAttribute('aria-hidden', 'true')
  const detailCopy = document.createElement('div')
  detailCopy.className = 'journal-detail-copy'
  detailCopy.setAttribute('aria-live', 'polite')
  detailCopy.setAttribute('aria-atomic', 'true')
  const detailChapter = document.createElement('p')
  detailChapter.className = 'journal-detail-chapter'
  const detailTitle = document.createElement('h3')
  detailTitle.className = 'journal-entry-title'
  const hint = document.createElement('p')
  hint.className = 'journal-hint'
  detailCopy.append(detailChapter, detailTitle, hint)
  detail.append(detailArt, detailCopy)

  const celebrateButton = document.createElement('button')
  celebrateButton.type = 'button'
  celebrateButton.className = 'journal-celebrate'
  celebrateButton.hidden = true
  celebrateButton.setAttribute('aria-live', 'polite')

  const seal = document.createElement('span')
  seal.className = 'journal-seal'
  seal.textContent = '✓'
  seal.hidden = true
  seal.setAttribute('aria-hidden', 'true')

  const summary = document.createElement('div')
  summary.className = 'journal-summary'
  summary.append(seal, count, celebrateButton)
  header.append(heading, summary, progress)

  const hoverMedia = window.matchMedia('(any-hover: hover)')
  let selected = 0
  let hovered: number | null = null
  let unlocked: ReadonlySet<MomentId> = new Set()

  const rows = MOMENT_CHAPTERS.length
  const columns = MOMENT_CHAPTERS[0]!.moments.length
  const tiles: {
    button: HTMLButtonElement
    title: HTMLSpanElement
    moment: Moment
    chapter: string
    position: string
  }[] = []

  const showDetail = (): void => {
    const entry = tiles[hovered ?? selected]!
    const discovered = unlocked.has(entry.moment.id)
    detail.classList.toggle('unlocked', discovered)
    detailArt.style.setProperty('--stamp-position', entry.position)
    detailChapter.textContent = discovered ? entry.chapter : 'Clue'
    detailTitle.hidden = !discovered
    detailTitle.textContent = discovered ? entry.moment.title : ''
    hint.textContent = discovered ? entry.moment.note : entry.moment.hint
  }

  const selectTile = (index: number): void => {
    selected = index
    hovered = null
    tiles.forEach(({ button }, tileIndex) => {
      button.tabIndex = tileIndex === selected ? 0 : -1
      button.setAttribute('aria-selected', String(tileIndex === selected))
    })
    showDetail()
  }

  MOMENT_CHAPTERS.forEach((chapter, rowIndex) => {
    const group = document.createElement('div')
    group.className = 'journal-chapter'
    group.setAttribute('role', 'rowgroup')
    const label = document.createElement('div')
    label.className = 'journal-chapter-title'
    label.textContent = chapter.title
    label.setAttribute('aria-hidden', 'true')
    const row = document.createElement('div')
    row.className = 'moment-row'
    row.setAttribute('role', 'row')
    row.setAttribute('aria-label', chapter.title)

    chapter.moments.forEach((moment, columnIndex) => {
      const index = tiles.length
      // The stamp sheet follows the same row and column order as the Journal.
      const position = `${columnIndex * 100 / (columns - 1)}% ${rowIndex * 100 / (rows - 1)}%`
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'moment-tile'
      button.dataset.moment = moment.id
      button.setAttribute('role', 'gridcell')

      const stamp = document.createElement('span')
      stamp.className = 'journal-stamp'
      stamp.style.setProperty('--stamp-position', position)
      stamp.setAttribute('aria-hidden', 'true')
      const title = document.createElement('span')
      title.className = 'moment-label'
      title.setAttribute('aria-hidden', 'true')
      button.append(stamp, title)
      row.appendChild(button)
      tiles.push({ button, title, moment, chapter: chapter.title, position })

      button.addEventListener('pointerenter', event => {
        if (!hoverMedia.matches || event.pointerType === 'touch') return
        hovered = index
        showDetail()
      })
      button.addEventListener('pointerleave', () => {
        if (hovered !== index) return
        hovered = null
        showDetail()
      })
      button.addEventListener('click', () => selectTile(index))
    })

    group.append(label, row)
    grid.appendChild(group)
  })

  pages.append(header, grid, detail)
  dialog.append(closeButton, pages)
  layer.append(backdrop, dialog)
  ui.appendChild(layer)

  let open = false
  let closeTimer = 0
  let celebrationStatus: CelebrationRewardStatus = 'ready'
  const setBackgroundInert = createModalBackground(ui, layer)

  const syncCelebrationReward = (): void => {
    const view = celebrationRewardView(unlocked.size, celebrationStatus)
    celebrateButton.hidden = view.hidden
    seal.hidden = view.hidden
    celebrateButton.disabled = view.disabled
    celebrateButton.textContent = view.label
  }

  const setOpen = (value: boolean): void => {
    if (open === value) return
    open = value
    window.clearTimeout(closeTimer)
    trigger.setAttribute('aria-expanded', String(open))
    layer.inert = !open
    setBackgroundInert(open)

    if (open) {
      hovered = null
      showDetail()
      layer.hidden = false
      pages.scrollTop = 0
      if (options.reducedMotion()) layer.classList.add('open')
      else requestAnimationFrame(() => { if (open) layer.classList.add('open') })
    } else {
      layer.classList.remove('open')
      trigger.focus({ preventScroll: true })
      if (options.reducedMotion()) layer.hidden = true
      else closeTimer = window.setTimeout(() => { layer.hidden = true }, CLOSE_MS)
    }
    options.onOpenChange?.(open)
    if (open) closeButton.focus({ preventScroll: true })
  }

  trigger.addEventListener('click', () => {
    if (trigger.inert || trigger.closest('[inert]')) return
    setOpen(true)
  })
  closeButton.addEventListener('click', () => setOpen(false))
  backdrop.addEventListener('click', () => setOpen(false))
  celebrateButton.addEventListener('click', () => {
    if (celebrateButton.disabled) return
    setOpen(false)
    options.onCelebrate?.()
  })

  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
      return
    }

    const active = document.activeElement
    const tileIndex = tiles.findIndex(({ button }) => button === active)
    if (tileIndex >= 0 && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault()
      const row = Math.floor(tileIndex / columns)
      const column = tileIndex % columns
      let next = tileIndex
      if (event.key === 'ArrowLeft') next = row * columns + (column + columns - 1) % columns
      if (event.key === 'ArrowRight') next = row * columns + (column + 1) % columns
      if (event.key === 'ArrowUp') next = ((row + rows - 1) % rows) * columns + column
      if (event.key === 'ArrowDown') next = ((row + 1) % rows) * columns + column
      selectTile(next)
      tiles[next]!.button.focus()
      return
    }

    if (event.key !== 'Tab') return
    const focusable = [
      closeButton,
      ...(celebrateButton.hidden || celebrateButton.disabled ? [] : [celebrateButton]),
      tiles[selected]!.button,
    ]
    const current = focusable.indexOf(document.activeElement as HTMLButtonElement)
    if (event.shiftKey && current <= 0) {
      event.preventDefault()
      focusable.at(-1)?.focus()
    } else if (!event.shiftKey && current === focusable.length - 1) {
      event.preventDefault()
      focusable[0]?.focus()
    }
  })

  let toastShowing = false
  const toastQueue: Moment[] = []
  const toastHost = document.createElement('div')
  toastHost.className = 'moment-toast'
  toastHost.setAttribute('role', 'status')
  toastHost.setAttribute('aria-live', 'polite')
  toastHost.hidden = true
  ui.appendChild(toastHost)

  const showNextToast = (): void => {
    const moment = toastQueue.shift()
    if (!moment) {
      toastShowing = false
      toastHost.hidden = true
      return
    }

    toastShowing = true
    toastHost.replaceChildren()
    const title = document.createElement('strong')
    title.textContent = moment.title
    const copy = document.createElement('span')
    copy.textContent = moment.note
    toastHost.append(title, copy)
    toastHost.hidden = false
    requestAnimationFrame(() => toastHost.classList.add('show'))
    window.setTimeout(() => {
      toastHost.classList.remove('show')
      window.setTimeout(() => {
        toastHost.hidden = true
        showNextToast()
      }, options.reducedMotion() ? 0 : 320)
    }, 3000)
  }

  const api: JournalUI = {
    toast(moment) {
      toastQueue.push(moment)
      if (!toastShowing) showNextToast()
    },
    setUnlocked(discoveries) {
      unlocked = discoveries
      for (const { button, title, moment } of tiles) {
        const isUnlocked = unlocked.has(moment.id)
        button.classList.toggle('unlocked', isUnlocked)
        button.setAttribute(
          'aria-label',
          isUnlocked ? moment.title : `Locked moment: ${moment.hint}`,
        )
        title.textContent = isUnlocked ? moment.title.replace('Homewrecker', 'Home\u00adwrecker') : '?'
      }
      count.textContent = `${unlocked.size} of ${MOMENTS.length} moments`
      progress.value = unlocked.size
      const latest = [...unlocked].at(-1)
      const latestIndex = tiles.findIndex(({ moment }) => moment.id === latest)
      if (!open) selectTile(Math.max(0, latestIndex))
      else showDetail()
      syncCelebrationReward()
    },
    setCelebrationStatus(status) {
      celebrationStatus = status
      syncCelebrationReward()
    },
    close() { setOpen(false) },
    isOpen() { return open },
    isToastIdle() { return !toastShowing && toastQueue.length === 0 },
  }

  api.setUnlocked(journal.unlocked)
  return api
}
