/**
 * Text helpers that reproduce how the Python runner read text, so that the
 * TypeScript scorer builds the same judge inputs and reads the same keys.
 *
 * Python opened every input with `errors='replace'` in text mode: invalid
 * UTF-8 becomes U+FFFD, a BOM is kept, and `\r\n` and `\r` become `\n`
 * (universal newlines). Its `str.strip()` and the regex `\s` use Python's
 * whitespace set, which is not the JavaScript set. Its slices count code
 * points, not UTF-16 units.
 */
import { readFileSync } from 'node:fs'

const decoder = new TextDecoder(`utf-8`, { fatal: false, ignoreBOM: true })

/** Decodes bytes as Python's `bytes.decode('utf-8', 'replace')` does. */
export function decodeLossy(bytes: Uint8Array): string {
  return decoder.decode(bytes)
}

/** Universal newlines: `\r\n` and a lone `\r` become `\n`. */
export function universalNewlines(text: string): string {
  return text.replace(/\r\n?/g, `\n`)
}

/** `open(path, errors='replace').read()`. */
export function readTextLossy(path: string): string {
  return universalNewlines(decodeLossy(readFileSync(path)))
}

/**
 * The pieces of a text between its `\n`s. A text that ends in `\n` has an
 * empty last piece; every caller skips it, since no line it reads is empty.
 */
export function textLines(text: string): Array<string> {
  return text.split(`\n`)
}

/**
 * The characters for which Python's `str.isspace()` is true, as a regex
 * character-class body. Python's `\s` (for str patterns) and `str.strip()`
 * use this set. JavaScript's set differs: it adds U+FEFF and lacks U+001C to
 * U+001F and U+0085.
 */
export const PY_WS = `\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000`

const wsChar = new RegExp(`^[${PY_WS}]$`)

/**
 * Python's `str.strip()` with no arguments, in one pass from each end (a
 * regular expression anchored at the end would retry every inner whitespace
 * run, which is quadratic). Past either end `charAt` gives ``, which is not
 * whitespace, so each scan stops there.
 */
export function pyStrip(s: string): string {
  let start = 0
  while (wsChar.test(s.charAt(start))) start++
  let end = s.length
  while (wsChar.test(s.charAt(end - 1))) end--
  return s.slice(start, end)
}

/** Python's `s[:n]` on a str: the first `n` code points. */
export function codePointSlice(s: string, n: number): string {
  let units = 0
  let points = 0
  while (units < s.length && points < n) {
    const c = s.codePointAt(units)!
    units += c > 0xffff ? 2 : 1
    points++
  }
  return s.slice(0, units)
}

/** Python's repr of a pair of exit statuses (a number, or `T`), as the verify report prints it: `(1, 0)`, `('T', 0)`. */
export function pyPairRepr(a: number | string, b: number | string): string {
  const repr = (v: number | string) =>
    typeof v === `string` ? `'${v}'` : String(v)
  return `(${repr(a)}, ${repr(b)})`
}
