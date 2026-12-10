// A loaded module's key by its code, without its comments and formatting
// (maintainer request, 2026-12-09: a cached kill must stay valid; it need not
// keep the evidence text). A doc comment on a law, or a reformat of a source,
// then leaves every stored unit that loaded the file reusable.
//
// The key is the TypeScript printer's output for the file with its comments
// removed, so two texts with one syntax tree have one key: whitespace, line
// breaks between tokens, and comments do not count, while a string's,
// a template's, a regular expression's or JSX text's own characters do, and
// so does a line break that inserts a semicolon (`return` before a line
// break returns nothing), since the tree holds it. Comments that change what
// runs stay in the key, from the comment to its line's end:
//
// - `@vitest-environment` and `@jest-environment` (and `-options`), which
//   Vitest reads from a test file's text to choose its environment;
// - `@jsx`, `@jsxFrag`, `@jsxRuntime`, and `@jsxImportSource`, which esbuild
//   honors when it compiles the file;
// - `@vite-ignore`, which keeps Vite from rewriting a dynamic import.
//
// A text that does not parse has no code key: the caller keys it by its text.
// A config plugin other than Vite's and Vitest's own may read a comment (a
// conditional-compilation plugin does), so check.mjs keys every module by its
// text when the config has one with a load or transform hook. Limit: a test
// whose outcome depends on a function's source text (Function.prototype
// .toString) or on a stack trace's line numbers sees no comment edit.
import { createHash } from 'node:crypto'

// A JavaScript or TypeScript module, by its extension.
const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/
// A comment that changes what runs, from its tag to the end of its line.
const PRAGMA =
  /@(?:(?:vitest|jest)-environment(?:-options)?|jsx(?:Frag|Runtime|ImportSource)?|vite-ignore)\b[^\n]*/g

/** Whether a module path is keyed by its code: a JS or TS file outside node_modules. */
export const isCodePath = (path) =>
  CODE.test(path) && !path.includes(`/node_modules/`)

const sha1 = (text) => createHash(`sha1`).update(text).digest(`hex`)

/**
 * The code key of a module's text, or undefined when the text does not
 * parse. `ts` is the CLI's own TypeScript (analysis.mjs, cliTypeScript).
 */
export function codeKey(ts, path, text) {
  const kind = path.endsWith(`.tsx`)
    ? ts.ScriptKind.TSX
    : path.endsWith(`.jsx`)
      ? ts.ScriptKind.JSX
      : /\.[cm]?js$/.test(path)
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    false,
    kind,
  )
  // The parser's own diagnostics (not part of the public API): a text with a
  // syntax error has no tree to print faithfully.
  if (source.parseDiagnostics === undefined || source.parseDiagnostics.length)
    return undefined
  const printed = ts
    .createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed })
    .printFile(source)
  const pragmas = text.match(PRAGMA) ?? []
  return `code:${sha1(`${printed}\0${pragmas.join(`\n`)}`)}`
}
