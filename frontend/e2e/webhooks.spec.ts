import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'
import { PNG } from 'pngjs'
import { apiJson, newGuestDesign, signUp, waitForEditor } from './helpers'

type Delivery = { headers: IncomingHttpHeaders; form: FormData }

let server: Server
let address: string
let status = 200
const got: Delivery[] = []

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } }).formData()
    got.push({ headers: req.headers, form })
    res.writeHead(status).end()
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/in`
})
test.afterAll(() => {
  server.close()
})

test('add a webhook, test it and send a carousel to it', async ({ page }) => {
  await signUp(page.request)
  await page.goto('/settings')
  await page.getByRole('textbox', { name: 'Webhook name' }).fill('Scheduler')
  await page.getByRole('textbox', { name: 'Webhook address' }).fill('http://10.0.0.1/in')
  await page.getByRole('button', { name: 'Add webhook' }).click()
  await expect(page.getByRole('alert')).toHaveText('Use an https address')
  await page.getByRole('textbox', { name: 'Webhook address' }).fill(address)
  await page.getByRole('button', { name: 'Add webhook' }).click()
  await expect(page.getByText("Copy the secret for Scheduler now. You won't see it again.")).toBeVisible()
  const secret = (await page.locator('code').filter({ hasText: /^kw_/ }).textContent())!.trim()

  await page.getByRole('button', { name: 'Send a test' }).click()
  await expect(page.getByText('Test sent to Scheduler. Check that it arrived.')).toBeVisible()
  expect(got).toHaveLength(1)
  expect(got[0].headers.authorization).toBe(`Bearer ${secret}`)
  expect(got[0].form.get('event')).toBe('test')

  const blank = (id: string, color: string) => ({ id, width: 1080, height: 1080, background: { type: 'solid', color }, elements: [] })
  const design = await apiJson(page.request, 'POST', '/api/designs', {
    title: 'Plant swap', doc: { pages: [blank('p1', '#ff0000'), blank('p2', '#0000ff')], settings: {} },
  })
  await page.goto(`/design/${design.id}`)
  await waitForEditor(page)
  await page.getByRole('button', { name: 'Download', exact: true }).last().click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('button[aria-haspopup="listbox"]').click()
  await page.getByRole('option', { name: /^PNG/ }).click()
  await dialog.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(dialog.getByText('Sends 2 PNG files, one per page.')).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Caption' }).fill('Saturday, 10 to 2')

  // a refusal is shown, and the caption is still there for another go
  status = 500
  await dialog.getByRole('button', { name: 'Send to Scheduler' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Scheduler answered with an error (500)')
  await expect(dialog.getByRole('textbox', { name: 'Caption' })).toHaveValue('Saturday, 10 to 2')

  status = 200
  await dialog.getByRole('button', { name: 'Send to Scheduler' }).click()
  await expect(dialog).toBeHidden({ timeout: 30_000 })
  await expect(page.getByText('Sent to Scheduler')).toBeVisible()
  expect(got).toHaveLength(3)
  const { form } = got[2]
  expect(form.get('event')).toBe('design.sent')
  expect(form.get('title')).toBe('Plant swap')
  expect(form.get('caption')).toBe('Saturday, 10 to 2')
  expect(form.get('design_url')).toMatch(new RegExp(`/design/${design.id}$`))
  expect(form.get('file_count')).toBe('2')
  // pages arrive in order, each as its own image
  const files = [form.get('file_1') as File, form.get('file_2') as File]
  expect(files.map((f) => f.name)).toEqual(['Plant swap-1.png', 'Plant swap-2.png'])
  const corners = await Promise.all(files.map(async (f) => [...PNG.sync.read(Buffer.from(await f.arrayBuffer())).data.subarray(0, 3)]))
  expect(corners).toEqual([[255, 0, 0], [0, 0, 255]])
})

test('guests only get the download button', async ({ page }) => {
  await newGuestDesign(page)
  await page.getByRole('button', { name: 'Download', exact: true }).last().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: /^Download/ })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0)
})
