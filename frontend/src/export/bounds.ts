// Geometry for the pictures a backup carries (see previews.ts). Nothing here touches
// the DOM, so it runs in the unit tests.

export type Box = { x: number; y: number; w: number; h: number }

/** A page's pictures are this many pixels on their long side. */
export const PREVIEW_LONG_SIDE = 2160
const MAX_SCALE = 4

/** Picture pixels per page unit. Small pages stop at 4x so they don't blow up. */
export function previewScale(width: number, height: number): number {
  return Math.min(MAX_SCALE, PREVIEW_LONG_SIDE / Math.max(width, height, 1))
}

/** The part of `rect` inside the page, grown by `pad` and snapped out to whole units. Null when none of it is. */
export function regionInPage(rect: Box, page: { width: number; height: number }, pad = 0): Box | null {
  const x0 = Math.max(0, Math.floor(rect.x - pad))
  const y0 = Math.max(0, Math.floor(rect.y - pad))
  const x1 = Math.min(page.width, Math.ceil(rect.x + rect.w + pad))
  const y1 = Math.min(page.height, Math.ceil(rect.y + rect.h + pad))
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null
}

/** The smallest box around every pixel that isn't fully clear, in pixels. Null for an empty picture. */
export function paintedBounds(rgba: Uint8ClampedArray, width: number, height: number): Box | null {
  let x0 = width
  let y0 = height
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < height; y++) {
    const row = y * width * 4
    for (let x = 0; x < width; x++) {
      if (rgba[row + x * 4 + 3] === 0) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/**
 * True when the paint reaches a side of the drawn region that isn't also a side of the page,
 * which means the region may have cut the drawing off and a wider one is needed.
 * `painted` and `size` are in pixels; `region` is in page units.
 */
export function cutOff(painted: Box, size: { w: number; h: number }, region: Box, page: { width: number; height: number }): boolean {
  return (
    (painted.x === 0 && region.x > 0) ||
    (painted.y === 0 && region.y > 0) ||
    (painted.x + painted.w === size.w && region.x + region.w < page.width) ||
    (painted.y + painted.h === size.h && region.y + region.h < page.height)
  )
}

/** A pixel box inside a region drawn at `scale`, as a box on the page (two decimals). */
export function toPageBox(painted: Box, region: Box, scale: number): Box {
  const r = (n: number) => Math.round(n * 100) / 100
  return { x: r(region.x + painted.x / scale), y: r(region.y + painted.y / scale), w: r(painted.w / scale), h: r(painted.h / scale) }
}
