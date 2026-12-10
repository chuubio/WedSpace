/**
 * Shared Directional Marquee Selection & Shortcut Safety Utilities
 * for Workspace 2D and Workspace 3D.
 *
 * Directional semantics (Canva / Figma / CAD standard):
 * - Left-to-right drag (endX >= startX): 'window' mode — selects objects FULLY CONTAINED in rect.
 * - Right-to-left drag (endX < startX):  'crossing' mode — selects objects INTERSECTING rect.
 */

export const MARQUEE_DRAG_THRESHOLD_PX = 6

export function normalizeMarqueeRect(startX, startY, endX, endY) {
  const sx = Number(startX || 0)
  const sy = Number(startY || 0)
  const ex = Number(endX || 0)
  const ey = Number(endY || 0)
  const minX = Math.min(sx, ex)
  const maxX = Math.max(sx, ex)
  const minY = Math.min(sy, ey)
  const maxY = Math.max(sy, ey)
  return {
    startX: sx,
    startY: sy,
    endX: ex,
    endY: ey,
    minX,
    maxX,
    minY,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
    mode: ex >= sx ? 'window' : 'crossing',
  }
}

export function isBoxContained(box, rect) {
  return (
    box.minX >= rect.minX &&
    box.maxX <= rect.maxX &&
    box.minY >= rect.minY &&
    box.maxY <= rect.maxY
  )
}

export function isBoxIntersecting(box, rect) {
  return !(
    box.maxX < rect.minX ||
    box.minX > rect.maxX ||
    box.maxY < rect.minY ||
    box.minY > rect.maxY
  )
}

/**
 * Selects IDs from `boxes` ({ id, minX, maxX, minY, maxY }) matching `marqueeRect`.
 * When `additive` is true (Shift held at drag start), merges with `existingIds`.
 */
export function selectBoxesByMarquee(boxes = [], marqueeRect, existingIds = [], additive = false) {
  if (!marqueeRect) return additive ? [...existingIds] : []
  const tester = marqueeRect.mode === 'window' ? isBoxContained : isBoxIntersecting
  const matched = []
  for (const box of boxes) {
    if (!box) continue
    if (tester(box, marqueeRect)) {
      matched.push(box.id)
    }
  }
  if (!additive) return matched
  const seen = new Set(existingIds.map((id) => String(id)))
  const merged = [...existingIds]
  for (const id of matched) {
    if (!seen.has(String(id))) {
      seen.add(String(id))
      merged.push(id)
    }
  }
  return merged
}

/**
 * Returns true if the keyboard event target is an editable form/text control
 * where workspace shortcuts (V, B, W, E, R, etc.) must NEVER fire.
 */
export function isEditableTarget(target) {
  if (!target) return false
  const tag = String(target.tagName || '').toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true
  if (target.isContentEditable) return true
  if (typeof target.closest === 'function' && target.closest('[contenteditable="true"]')) return true
  return false
}
