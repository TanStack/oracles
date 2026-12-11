/**
 * An oracle file opens with its law block: the block comment that future
 * agents read first, to learn what the oracle owns, what it promises, and
 * why, before they change the oracle or its code (`oracles-design` step 1 in
 * `@tanstack/oracles`; decision by Kyle Mathews (GitHub KyleAMathews),
 * 2026-12-09, that this rule enforces it). This rule reports:
 *
 * - `missingLawBlock`, at line 1, in an oracle file with no block comment
 *   before its first statement. Line comments are no law block, and neither
 *   is a block comment after the first statement.
 * - `missingContract`, at the law block, when no fenced code block in it is
 *   a contract: a fence with an arrow line, whose comment (from its first
 *   `//` outside a string or a regular expression literal) starts with `→`.
 * - `contractNotPublic`, once per contract line whose call side (its text
 *   before that first `//`, with strings and literals left out) uses `expect`, `assert`,
 *   `differs`, `observe`, `fc.`, or the identifier `pass`. A contract shows
 *   the public API as a caller writes it, never an assertion or a test
 *   helper. A name as a property (`.pass`, `pass:`) or inside a longer name
 *   (`expectations`, `$expect`) is no use.
 *
 * The law block is the first block comment before the first statement. An
 * oracle file is one that calls `oracleProperty`, or passes an object with
 * an `owns` key to a call outside an assertion, as the gap check of
 * `@tanstack/oracles` reads oracle files: the rule asks its reader
 * (`@tanstack/oracles/declarations`). Any other file, such as a companion
 * module for a model, is not read.
 *
 * Limits: the rule reads the comment's text. A fence that is never closed
 * runs to the end of the block. In a plain block comment, a code line that
 * starts with `*` loses it, as a JSDoc line does. A string that spans lines,
 * and a template literal's substitutions, are read as string text. A helper
 * reached through another name is not seen. A `/` after a closing bracket,
 * a name, a number, or a postfix `++` or `--` is a division; after an operator, opening
 * punctuation, or nothing, it starts a regular expression literal, so a
 * literal after a keyword such as `return` is read as a division.
 */
import { declarationsOf } from '@tanstack/oracles/declarations'

// The test helpers and assertions that a contract line must not call: each
// pattern's first group is the name the report gives. A name counts only as
// a whole JavaScript identifier, so `$expect` and `πexpect` are other names.
const HELPERS = [
  /(?<![\p{ID_Continue}$])(expect|assert|differs|observe)\s*\(/u,
  /(?<![\p{ID_Continue}$])(assert)\s*\./u,
  /(?<![\p{ID_Continue}$])(fc)\s*\./u,
  /(?<![\p{ID_Continue}$.])(pass)(?![\p{ID_Continue}$])(?!\s*:)/u,
]

// The characters after which a `/` starts a regular expression literal, not
// a division: the start of the line, or an operator or opening punctuation.
const BEFORE_REGEX = new Set(`(,=:[!&|?{};+-*%<>~^`)

/** Whether a `/` after `before`, the code so far, starts a regular expression. */
function startsRegex(before) {
  const last = before.at(-1) ?? `(`
  if (last !== `+` && last !== `-`) return BEFORE_REGEX.has(last)
  // A run of `+` or `-` pairs into postfix `++` or `--`, which end an
  // operand, so a `/` after an even run divides, and one after an odd run
  // (as in `n+++/re/`) starts a literal. The run is counted from the end,
  // in one pass.
  let run = 0
  while (before[before.length - 1 - run] === last) run += 1
  return run % 2 === 1
}

/**
 * A line of code split at its first `//` outside a string or a regular
 * expression literal: the code before it, with each string's and literal's
 * text left out, and the comment after it, or undefined.
 */
function splitLine(text) {
  let code = ``
  // The closing delimiter while inside a string or a literal.
  let quote
  // Inside a literal's character class, where `/` closes nothing.
  let inClass = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (quote !== undefined) {
      if (char === `\\`) i += 1
      else if (quote === `/` && (inClass || char === `[`))
        inClass = char !== `]`
      else if (char === quote) {
        quote = undefined
        code += char
      }
    } else if (char === `/` && text[i + 1] === `/`)
      return { code, comment: text.slice(i + 2) }
    else {
      if (char === `'` || char === `"` || char === '`') quote = char
      else if (char === `/` && startsRegex(code.trimEnd())) quote = char
      code += char
    }
  }
  return { code }
}

const isArrowLine = (text) => splitLine(text).comment?.trimStart()[0] === `→`

/** The first helper that a contract line's call side uses, or undefined. */
function helperOf(text) {
  const { code } = splitLine(text)
  for (const pattern of HELPERS) {
    const match = pattern.exec(code)
    if (match) return match[1]
  }
  return undefined
}

/** The fences of a block comment, each a list of `{ text, line }`. */
function fencesOf(comment) {
  const fences = []
  let open
  for (const [index, raw] of comment.value.split(`\n`).entries()) {
    const text = raw.replace(/^\s*\*\s?/, ``)
    const line = comment.loc.start.line + index
    if (text.trimStart().startsWith('```')) {
      if (open === undefined) open = []
      else {
        fences.push(open)
        open = undefined
      }
    } else if (open !== undefined) open.push({ text, line })
  }
  if (open !== undefined) fences.push(open)
  return fences
}

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: `problem`,
    docs: {
      description: `Report an oracle file without a law block, a law block without a contract, and a contract line that calls a test helper or assertion.`,
    },
    schema: [],
    messages: {
      missingLawBlock: `This oracle file has no law block. Open it with a block comment that says what the oracle owns, shows its contract as \`call // → result\` lines, and states its laws (oracles-design step 1): agents read it before they change the oracle or the code it owns.`,
      missingContract: `The law block has no contract. Add a fenced code block of \`call // → result\` lines that call the public API, right after the sentences on what the oracle owns (oracles-design step 1).`,
      contractNotPublic: `This contract line calls \`{{name}}\`, a test helper or assertion. A contract line is the public API call as a caller writes it, then \`// →\` and the result the caller sees.`,
    },
  },
  create(context) {
    const { sourceCode } = context
    return {
      'Program:exit'(program) {
        // An oracle file has a call, so its body has a first statement.
        if (!declarationsOf(context.filename, sourceCode.text).oracleFile)
          return
        const [first] = program.body
        const block = sourceCode
          .getAllComments()
          .find(
            (comment) =>
              comment.type === `Block` && comment.range[1] <= first.range[0],
          )
        if (block === undefined) {
          context.report({
            loc: { line: 1, column: 0 },
            messageId: `missingLawBlock`,
          })
          return
        }
        const contracts = fencesOf(block).filter((fence) =>
          fence.some(({ text }) => isArrowLine(text)),
        )
        if (contracts.length === 0)
          context.report({ loc: block.loc.start, messageId: `missingContract` })
        for (const { text, line } of contracts.flat()) {
          const name = helperOf(text)
          if (name !== undefined)
            context.report({
              loc: { line, column: 0 },
              messageId: `contractNotPublic`,
              data: { name },
            })
        }
      },
    }
  },
}
