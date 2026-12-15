import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { flatten, placeholders, type Catalog } from './core'

const dir = fileURLToPath(new URL('./locales', import.meta.url))
const load = (file: string) => flatten(JSON.parse(readFileSync(join(dir, file), 'utf8')) as Catalog)
const english = load('en.json')
const others = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'en.json')

// a key's base name, so "pages_few" in a translation matches "pages_one"/"pages_other" in English
const PLURAL = /_(zero|one|two|few|many|other)$/
const base = (k: string) => k.replace(PLURAL, '')
const englishBases = new Set([...english.keys()].map(base))

describe('English catalog', () => {
  it('has no empty strings', () => {
    for (const [k, v] of english) expect(v.trim(), k).not.toBe('')
  })

  it('has every key the code asks for', () => {
    const src = fileURLToPath(new URL('..', import.meta.url))
    const files: string[] = []
    const walk = (d: string) => {
      for (const name of readdirSync(d)) {
        const p = join(d, name)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.tsx?$/.test(name) && !name.endsWith('.test.ts')) files.push(p)
      }
    }
    walk(src)
    const missing: string[] = []
    for (const f of files) {
      for (const m of readFileSync(f, 'utf8').matchAll(/\bt\('([\w.]+)'/g)) {
        if (!english.has(m[1]) && !englishBases.has(m[1])) missing.push(`${m[1]} (${f.slice(src.length)})`)
      }
    }
    expect(missing).toEqual([])
  })
})

describe.each(others.length ? others : ['(none yet)'])('%s', (file) => {
  if (file === '(none yet)') return it.skip('no translations yet')

  const catalog = load(file)

  it('only uses keys English has', () => {
    const unknown = [...catalog.keys()].filter((k) => !englishBases.has(base(k)))
    expect(unknown).toEqual([])
  })

  it('keeps the same placeholders', () => {
    for (const [k, v] of catalog) {
      const en = placeholders(english.get(k) ?? english.get(`${base(k)}_other`) ?? '')
      // plural forms may leave the number out ("eine Seite"), but can't invent placeholders
      if (PLURAL.test(k)) expect(placeholders(v).filter((p) => !en.includes(p)), `${file}: ${k}`).toEqual([])
      else expect(placeholders(v), `${file}: ${k}`).toEqual(en)
    }
  })
})
