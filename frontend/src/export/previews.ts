import type { DesignDoc, DesignElement, Page } from '@/doc/schema'
import { cutOff, paintedBounds, previewScale, toPageBox } from './bounds'
import { drawElement, drawPage, preparePage } from './raster'

// Pictures of a design as this editor draws it: each page, and each element by itself.
// A backup carries them so another program can show the design exactly, even the parts
// it has no equivalent for. docs/file-format.md describes them.

/** One element drawn alone, and the box on the page that the picture covers. */
export type ElementPreview = { src: string; x: number; y: number; w: number; h: number }

export type PagePreview = {
  id: string
  /** Picture pixels per page unit. */
  scale: number
  /** The whole page. */
  full: string
  /** The page with nothing on it. Left out when the background is one flat color. */
  background?: string
  /** Visible elements by id. One that paints nothing on the page has no entry. */
  elements: Record<string, ElementPreview>
}

export type DesignPreviews = { pages: PagePreview[] }

// room around what Konva reports, for glows and curved text that reach past it
const PAD = 48

const tick = () => new Promise<void>((resolve) => setTimeout(resolve))

/** Photos as WebP, flat artwork as lossless PNG. A browser that can't write WebP gives PNG anyway. */
function encode(canvas: HTMLCanvasElement, photo: boolean): string {
  return photo ? canvas.toDataURL('image/webp', 0.92) : canvas.toDataURL('image/png')
}

function hasPhoto(page: Page): boolean {
  return page.background.type === 'image' || page.elements.some((el) => !el.hidden && el.type === 'image')
}

function crop(canvas: HTMLCanvasElement, x: number, y: number, w: number, h: number): HTMLCanvasElement {
  const out = document.createElement('canvas')
  out.width = w
  out.height = h
  out.getContext('2d')!.drawImage(canvas, x, y, w, h, 0, 0, w, h)
  return out
}

function elementPreview(page: Page, el: DesignElement, scale: number): ElementPreview | null {
  // first a close crop, then the whole page if the paint ran into the crop's edge
  for (const pad of [PAD, Infinity]) {
    const drawn = drawElement(page, el, scale, pad)
    if (!drawn) return null
    const { canvas, region } = drawn
    if (!canvas.width || !canvas.height) return null
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
    const painted = paintedBounds(data, canvas.width, canvas.height)
    if (!painted) return null
    if (Number.isFinite(pad) && cutOff(painted, { w: canvas.width, h: canvas.height }, region, page)) continue
    const src = encode(crop(canvas, painted.x, painted.y, painted.w, painted.h), el.type === 'image')
    return { src, ...toPageBox(painted, region, scale) }
  }
  return null
}

async function pagePreview(page: Page): Promise<PagePreview> {
  const scale = previewScale(page.width, page.height)
  await preparePage(page, scale)
  const out: PagePreview = { id: page.id, scale, full: encode(drawPage(page, scale), hasPhoto(page)), elements: {} }
  if (page.background.type !== 'solid') {
    out.background = encode(drawPage({ ...page, elements: [] }, scale), page.background.type === 'image')
  }
  for (const el of page.elements) {
    if (el.hidden) continue
    try {
      const preview = elementPreview(page, el, scale)
      if (preview) out.elements[el.id] = preview
    } catch {
      // a photo whose host won't let the canvas be read: the element goes without a picture
    }
    // let the page breathe between elements; a long design has hundreds
    await tick()
  }
  return out
}

/** Pictures of every page and every visible element. */
export async function makePreviews(doc: DesignDoc): Promise<DesignPreviews> {
  const pages: PagePreview[] = []
  for (const page of doc.pages) pages.push(await pagePreview(page))
  return { pages }
}
