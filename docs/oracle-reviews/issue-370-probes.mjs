// Run from the repository root. Historical instrumenters load from OS temp;
// no checkout edits or dependency installation are needed.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from '../../packages/oracles/node_modules/typescript-for-tanstack-oracles/lib/typescript.js'
import { instrument } from '../../packages/oracles/oracle-gaps/schemata.mjs'
import mutationSwitch from '../../packages/oracles/oracle-gaps/mutation-switch.cjs'

const directory = mkdtempSync(join(tmpdir(), `oracle-370-probes-`))
const base = `8b8a3d1ee4dcfffcc331069c9d2026e39d054902`
const reviewed = `e4c0ef59ed679f506fd22831169c8f76b21c6ce8`
const sourcePath = `packages/oracles/oracle-gaps/schemata.mjs`
async function historical(revision) {
  const raw = execFileSync(`git`, [`show`, `${revision}:${sourcePath}`], {
    encoding: `utf8`,
  })
  const text = raw.replace(
    /from '(\.\/[^']+)'/g,
    (_match, relative) =>
      `from ${JSON.stringify(new URL(`../../packages/oracles/oracle-gaps/${relative.slice(2)}`, import.meta.url).href)}`,
  )
  const path = join(directory, `${revision}.mjs`)
  writeFileSync(path, text)
  return (await import(pathToFileURL(path).href)).instrument
}
const combinations = (n) =>
  Array.from({ length: 2 ** n }, (_, bits) =>
    Array.from({ length: n }, (_, i) => Boolean(bits & (1 << i))),
  )

// Every &&/|| arrangement with 2–4 operators, on every Boolean tuple,
// both flat and explicitly left-grouped. A pair is one site and input tuple.
function chainShare(emit) {
  const totals = {}
  for (const grouped of [false, true]) {
    let pairs = 0,
      failures = 0
    for (let length = 2; length <= 4; length++) {
      const names = [`a`, `b`, `c`, `d`, `e`].slice(0, length + 1)
      for (const arrangement of combinations(length)) {
        const expression = arrangement.reduce((left, bit, i) => {
          const next = `${left} ${bit ? `&&` : `||`} ${names[i + 1]}`
          return grouped ? `(${next})` : next
        }, names[0])
        const source = `function f(${names.join(`,`)}) { return ${expression} }`
        const result = emit(ts, `/chain.js`, source, `chain.js`)
        for (const site of result.mutants.filter((m) =>
          [`&&`, `||`].includes(m.original),
        )) {
          const edited =
            source.slice(0, site.position) +
            site.replacement +
            source.slice(site.position + 2)
          const expected = new Function(`${edited}; return f`)()
          const actual = new Function(`globalThis`, `${result.code}; return f`)(
            {
              __oracleGaps: mutationSwitch({
                active: site.number,
                hit() {},
                infect() {},
                outcome() {},
              }),
            },
          )
          for (const input of combinations(length + 1)) {
            pairs++
            if (!Object.is(actual(...input), expected(...input))) failures++
          }
        }
      }
    }
    totals[grouped ? `parenthesized` : `flat`] = {
      pairs,
      failures,
      share: failures / pairs,
    }
  }
  return totals
}
function sizes(emit) {
  return [4, 6, 8].map((depth) => {
    let expression = `c`
    for (let i = 0; i < depth; i++) expression = `a && b && (${expression})`
    const source = `function f(a,b,c){return ${expression}}`
    return {
      depth,
      source: source.length,
      emitted: emit(ts, `/growth.js`, source, `growth.js`).code.length,
    }
  })
}
try {
  const original = await historical(base)
  const previous = await historical(reviewed)
  console.log(
    JSON.stringify(
      {
        base,
        reviewed,
        chainShare: {
          base: chainShare(original),
          current: chainShare(instrument),
        },
        sizes: {
          base: sizes(original),
          reviewed: sizes(previous),
          current: sizes(instrument),
        },
      },
      null,
      2,
    ),
  )
} finally {
  rmSync(directory, { recursive: true, force: true })
}
