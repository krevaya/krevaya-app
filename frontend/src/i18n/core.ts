// The parts of translation that don't touch the browser or the app's state, so they can be tested on
// their own. index.ts wires them up to the chosen language.

/** A locale file: nested groups of strings, read as dotted keys ("header.share"). */
export type Catalog = { [key: string]: string | Catalog }
export type Vars = Record<string, string | number>

/** Flatten a catalog to dotted keys. */
export function flatten(catalog: Catalog, prefix = '', out = new Map<string, string>()) {
  for (const [k, v] of Object.entries(catalog)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (typeof v === 'string') out.set(key, v)
    else flatten(v, key, out)
  }
  return out
}

const rules = new Map<string, Intl.PluralRules>()
function pluralRules(locale: string) {
  let r = rules.get(locale)
  if (!r) rules.set(locale, (r = new Intl.PluralRules(locale)))
  return r
}

// With a numeric count, "key" means "key_one", "key_other" and so on, picked by the language's own
// plural rules, with "_other" as the fallback.
function lookup(table: Map<string, string>, locale: string, key: string, count: number | undefined) {
  if (count === undefined) return table.get(key)
  return table.get(`${key}_${pluralRules(locale).select(count)}`) ?? table.get(`${key}_other`)
}

/**
 * The string for `key` in `messages`, falling back to English and then to the key itself, with
 * {placeholders} filled from `vars`.
 */
export function translate(messages: Map<string, string>, locale: string, english: Map<string, string>, key: string, vars?: Vars) {
  const count = typeof vars?.count === 'number' ? vars.count : undefined
  const raw = lookup(messages, locale, key, count) ?? lookup(english, 'en', key, count) ?? key
  if (!vars) return raw
  return raw.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole))
}

/**
 * Pick one of `available` for a saved language preference: the saved language when there is one,
 * otherwise the first of the browser's languages we have, matching "pt-BR" to "pt" if need be.
 */
export function pickLocale(pref: string | undefined, browser: readonly string[], available: readonly string[]) {
  const have = new Map(available.map((a) => [a.toLowerCase(), a]))
  const wanted = pref && pref !== 'system' ? [pref] : browser
  for (const w of wanted) {
    const lower = w.toLowerCase()
    const hit = have.get(lower) ?? have.get(lower.split('-')[0])
    if (hit) return hit
  }
  return 'en'
}

/** The {placeholders} a string uses, for checking that a translation keeps them. */
export function placeholders(s: string) {
  return [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
}
