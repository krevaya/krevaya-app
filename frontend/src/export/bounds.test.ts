import { describe, expect, it } from 'vitest'
import { cutOff, paintedBounds, previewScale, regionInPage, toPageBox } from './bounds'

/** A clear picture with one opaque rectangle. */
function picture(width: number, height: number, box?: { x: number; y: number; w: number; h: number }) {
  const data = new Uint8ClampedArray(width * height * 4)
  if (box) {
    for (let y = box.y; y < box.y + box.h; y++) {
      for (let x = box.x; x < box.x + box.w; x++) data[(y * width + x) * 4 + 3] = 255
    }
  }
  return data
}

describe('previewScale', () => {
  it('puts the long side at 2160 pixels', () => {
    expect(previewScale(1080, 1080)).toBe(2)
    expect(previewScale(1080, 1350)).toBeCloseTo(1.6)
    expect(previewScale(2480, 3508)).toBeCloseTo(2160 / 3508)
  })

  it('stops at 4x for small pages', () => {
    expect(previewScale(300, 100)).toBe(4)
  })
})

describe('regionInPage', () => {
  const page = { width: 1080, height: 1080 }

  it('pads and snaps out to whole units', () => {
    expect(regionInPage({ x: 100.4, y: 200.6, w: 50, h: 20 }, page, 8)).toEqual({ x: 92, y: 192, w: 67, h: 37 })
  })

  it('keeps only the part inside the page', () => {
    expect(regionInPage({ x: -40, y: 1000, w: 100, h: 200 }, page)).toEqual({ x: 0, y: 1000, w: 60, h: 80 })
  })

  it('is null for something entirely off the page', () => {
    expect(regionInPage({ x: 1200, y: 0, w: 50, h: 50 }, page, 10)).toBeNull()
  })
})

describe('paintedBounds', () => {
  it('finds the box around the paint', () => {
    expect(paintedBounds(picture(20, 10, { x: 3, y: 2, w: 5, h: 4 }), 20, 10)).toEqual({ x: 3, y: 2, w: 5, h: 4 })
  })

  it('counts faint pixels', () => {
    const data = picture(4, 4)
    data[(1 * 4 + 2) * 4 + 3] = 1
    expect(paintedBounds(data, 4, 4)).toEqual({ x: 2, y: 1, w: 1, h: 1 })
  })

  it('is null when nothing was painted', () => {
    expect(paintedBounds(picture(8, 8), 8, 8)).toBeNull()
  })
})

describe('cutOff', () => {
  const page = { width: 1080, height: 1080 }
  const size = { w: 200, h: 100 }

  it('is false when the paint sits inside the region', () => {
    expect(cutOff({ x: 10, y: 10, w: 100, h: 50 }, size, { x: 100, y: 100, w: 100, h: 50 }, page)).toBe(false)
  })

  it('is true when the paint reaches a side that is not the page edge', () => {
    expect(cutOff({ x: 0, y: 10, w: 100, h: 50 }, size, { x: 100, y: 100, w: 100, h: 50 }, page)).toBe(true)
    expect(cutOff({ x: 10, y: 10, w: 190, h: 50 }, size, { x: 100, y: 100, w: 100, h: 50 }, page)).toBe(true)
  })

  it('is false when that side is the page edge', () => {
    expect(cutOff({ x: 0, y: 0, w: 200, h: 100 }, size, { x: 0, y: 0, w: 1080, h: 1080 }, page)).toBe(false)
    expect(cutOff({ x: 0, y: 10, w: 100, h: 50 }, size, { x: 0, y: 100, w: 100, h: 50 }, page)).toBe(false)
  })
})

describe('toPageBox', () => {
  it('turns pixels in a region back into page units', () => {
    expect(toPageBox({ x: 10, y: 20, w: 300, h: 150 }, { x: 100, y: 200, w: 400, h: 400 }, 2)).toEqual({ x: 105, y: 210, w: 150, h: 75 })
  })

  it('rounds to two decimals', () => {
    expect(toPageBox({ x: 1, y: 1, w: 10, h: 10 }, { x: 0, y: 0, w: 10, h: 10 }, 1.6)).toEqual({ x: 0.63, y: 0.63, w: 6.25, h: 6.25 })
  })
})
