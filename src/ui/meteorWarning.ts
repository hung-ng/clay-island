import { Vector3, type Camera, type Object3D } from 'three'

/** Point toward the actual meteor until it enters the view. */
export function createMeteorWarning(ui: HTMLElement, camera: Camera) {
  const warning = document.createElement('div')
  warning.className = 'meteor-warning'
  warning.setAttribute('role', 'status')
  warning.hidden = true
  const arrow = document.createElement('span')
  arrow.setAttribute('aria-hidden', 'true')
  warning.append(arrow, 'Meteor incoming')
  ui.append(warning)

  let meteor: Object3D | null = null
  const point = new Vector3()
  return {
    track(actor: Object3D | null): void {
      meteor = actor
      if (!meteor) warning.hidden = true
    },
    update(visible: boolean): void {
      if (!visible || !meteor) {
        warning.hidden = true
        return
      }
      meteor.getWorldPosition(point).project(camera)
      const behind = point.z > 1
      const offscreen = behind || Math.abs(point.x) > 1 || Math.abs(point.y) > 1
      warning.hidden = !offscreen
      if (!offscreen) return

      const { clientWidth: width, clientHeight: height } = ui
      const x = (0.5 + 0.5 * (behind ? -point.x : point.x)) * width
      const y = behind ? 0 : (0.5 - point.y * 0.5) * height
      const insetX = Math.min(width * 0.5, 90)
      const left = Math.max(insetX, Math.min(width - insetX, x))
      const top = Math.max(72, Math.min(height - 166, y))
      const bearing = Math.atan2(y - top, x - left) + Math.PI / 2
      warning.style.left = `${left}px`
      warning.style.top = `${top}px`
      arrow.style.transform = `rotate(${bearing}rad)`
    },
  }
}
