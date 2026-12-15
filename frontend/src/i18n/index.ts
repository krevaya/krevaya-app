import { create } from 'zustand'
import { prefs } from '@/stores/auth'
import { flatten, pickLocale, translate, type Catalog, type Vars } from './core'
import en from './locales/en.json'

// English ships in the main bundle and fills any gaps; other languages load when chosen.
const english = flatten(en)
const loaders = import.meta.glob<{ default: Catalog }>(['./locales/*.json', '!./locales/en.json'])

/** Locale codes with a file in locales/, English first. */
export const LOCALES = ['en', ...Object.keys(loaders).map((p) => p.slice('./locales/'.length, -'.json'.length)).sort()]

/** A language's name in that language, e.g. "Deutsch" for "de". */
export function languageName(code: string) {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1)
  } catch {
    return code
  }
}

export const useLocale = create<{ locale: string; messages: Map<string, string> }>(() => ({ locale: 'en', messages: english }))

let latest = 0

/** Switch to the language in the user's settings, or the browser's when they haven't picked one. */
export async function applyLanguage() {
  const want = pickLocale(prefs().language as string | undefined, navigator.languages ?? [], LOCALES)
  const ticket = ++latest
  let messages = english
  if (want !== 'en') {
    try {
      messages = flatten((await loaders[`./locales/${want}.json`]()).default)
    } catch {
      return
    }
  }
  // a later call (the user clicked again) wins
  if (ticket !== latest) return
  useLocale.setState({ locale: want, messages })
  document.documentElement.lang = want
}

/** The interface string for `key` in the current language. Components should call useT() instead. */
export function t(key: string, vars?: Vars) {
  const { locale, messages } = useLocale.getState()
  return translate(messages, locale, english, key, vars)
}

/** t(), plus a re-render when the language changes. */
export function useT() {
  useLocale((s) => s.messages)
  return t
}
