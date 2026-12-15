import { describe, expect, it } from 'vitest'
import { flatten, pickLocale, placeholders, translate } from './core'

const english = flatten({
  file: { download: 'Download', copied: 'Copied {name}' },
  pages_one: '{count} page',
  pages_other: '{count} pages',
})

describe('translate', () => {
  const german = flatten({ file: { download: 'Herunterladen' } })

  it('reads nested groups as dotted keys', () => {
    expect(translate(german, 'de', english, 'file.download')).toBe('Herunterladen')
  })

  it('falls back to English, then to the key', () => {
    expect(translate(german, 'de', english, 'file.copied', { name: 'it' })).toBe('Copied it')
    expect(translate(german, 'de', english, 'file.nope')).toBe('file.nope')
  })

  it('fills placeholders and leaves unknown ones alone', () => {
    expect(translate(english, 'en', english, 'file.copied', { name: 'Poster' })).toBe('Copied Poster')
    expect(translate(english, 'en', english, 'file.copied', {})).toBe('Copied {name}')
  })

  it("picks plural forms by the language's own rules", () => {
    expect(translate(english, 'en', english, 'pages', { count: 1 })).toBe('1 page')
    expect(translate(english, 'en', english, 'pages', { count: 3 })).toBe('3 pages')
    // Polish uses "few" for 2-4, falling back to "other" when a form is missing
    const polish = flatten({ pages_one: '{count} strona', pages_few: '{count} strony', pages_other: '{count} stron' })
    expect(translate(polish, 'pl', english, 'pages', { count: 3 })).toBe('3 strony')
    expect(translate(polish, 'pl', english, 'pages', { count: 5 })).toBe('5 stron')
    const partial = flatten({ pages_other: '{count} stron' })
    expect(translate(partial, 'pl', english, 'pages', { count: 3 })).toBe('3 stron')
  })

  it('uses English plural rules when falling back to English', () => {
    expect(translate(new Map(), 'pl', english, 'pages', { count: 1 })).toBe('1 page')
  })
})

describe('pickLocale', () => {
  const available = ['en', 'de', 'pt-BR']

  it('follows the browser unless a language is saved', () => {
    expect(pickLocale(undefined, ['fr', 'de-AT'], available)).toBe('de')
    expect(pickLocale('system', ['pt-br'], available)).toBe('pt-BR')
    expect(pickLocale('de', ['pt-BR'], available)).toBe('de')
  })

  it('falls back to English', () => {
    expect(pickLocale(undefined, ['ja'], available)).toBe('en')
    expect(pickLocale('xx', [], available)).toBe('en')
  })
})

describe('placeholders', () => {
  it('lists them sorted', () => {
    expect(placeholders('{b} and {a}')).toEqual(['a', 'b'])
    expect(placeholders('none')).toEqual([])
  })
})
