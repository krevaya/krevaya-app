import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { PNG } from 'pngjs'
import { addLine, addShape, elements, insertHeadline, newGuestDesign, waitForEditor, waitForGuestSave } from './helpers'

type Preview = { src: string; x: number; y: number; w: number; h: number }
type Backup = {
  kind: string
  version: number
  doc: { pages: Array<{ id: string; width: number; height: number }> }
  files: Record<string, string>
  previews?: { pages: Array<{ id: string; scale: number; full: string; background?: string; elements: Record<string, Preview> }> }
}

function png(dataUrl: string) {
  expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true)
  return PNG.sync.read(Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'))
}

/** Paint on all four sides means the picture was cropped right up to the drawing. */
function paintedToEveryEdge(img: PNG) {
  const alpha = (x: number, y: number) => img.data[(y * img.width + x) * 4 + 3]
  const cols = [...Array(img.width).keys()]
  const rows = [...Array(img.height).keys()]
  return (
    cols.some((x) => alpha(x, 0)) && cols.some((x) => alpha(x, img.height - 1)) &&
    rows.some((y) => alpha(0, y)) && rows.some((y) => alpha(img.width - 1, y))
  )
}

test('a backup carries pictures of the page and of each element, and still opens', async ({ page }) => {
  await newGuestDesign(page, 'Instagram post')
  const heading = await insertHeadline(page)
  const heart = await addShape(page, 'Heart')
  const arrow = await addLine(page, 'Arrow')
  await waitForGuestSave(page)

  await page.getByRole('button', { name: 'File' }).click()
  const [file] = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    page.getByRole('menuitem', { name: 'Save a backup file' }).click(),
  ])
  expect(file.suggestedFilename()).toMatch(/\.krevaya\.json$/)
  const path = (await file.path())!
  const backup = JSON.parse(await readFile(path, 'utf8')) as Backup
  expect(backup).toMatchObject({ kind: 'krevaya-app/design', version: 1 })

  const previews = backup.previews!.pages
  expect(previews).toHaveLength(1)
  const [first] = previews
  const size = backup.doc.pages[0]
  expect(first.id).toBe(size.id)
  // an Instagram post is 1080 x 1350, so the long side lands on 2160 pixels
  expect(first.scale).toBeCloseTo(1.6)
  const full = png(first.full)
  expect([full.width, full.height]).toEqual([1728, 2160])
  // a flat white page needs no picture of its background
  expect(first.background).toBeUndefined()

  expect(Object.keys(first.elements).sort()).toEqual([heading.id, heart.id, arrow.id].sort())
  for (const el of [heading, heart, arrow]) {
    const pic = first.elements[el.id]
    const img = png(pic.src)
    // the picture covers exactly its box, at the page's scale
    expect(Math.abs(img.width - pic.w * first.scale)).toBeLessThan(0.05)
    expect(Math.abs(img.height - pic.h * first.scale)).toBeLessThan(0.05)
    expect(paintedToEveryEdge(img)).toBe(true)
    expect(pic.x).toBeGreaterThanOrEqual(0)
    expect(pic.y).toBeGreaterThanOrEqual(0)
    expect(pic.x + pic.w).toBeLessThanOrEqual(size.width)
    expect(pic.y + pic.h).toBeLessThanOrEqual(size.height)
  }

  // the heart's picture sits on the heart, and isn't a sliver of it
  const pic = first.elements[heart.id]
  expect(pic.x).toBeGreaterThan(heart.x - 2)
  expect(pic.y).toBeGreaterThan(heart.y - 2)
  expect(pic.x + pic.w).toBeLessThan(heart.x + heart.width + 2)
  expect(pic.y + pic.h).toBeLessThan(heart.y + heart.height + 2)
  expect(pic.w).toBeGreaterThan(heart.width * 0.8)
  expect(pic.h).toBeGreaterThan(heart.height * 0.8)

  // the pictures are an extra: the same file still opens as a design
  await page.goto('/designs')
  await page.locator('input[type="file"]').setInputFiles(path)
  await page.waitForURL(/\/local\//)
  await waitForEditor(page)
  expect((await elements(page)).map((e) => e.type)).toEqual(['text', 'shape', 'line'])
})
