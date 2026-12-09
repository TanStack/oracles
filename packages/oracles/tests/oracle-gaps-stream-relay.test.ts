// The CLI's stderr is its stream log, line for line (the greppable stream),
// whatever the size of a line and however slowly its reader reads. A
// supervised run's stderr reaches the reader through the supervisor, which
// passes it on and writes it to the stream log; the supervisor exits only once
// its stderr has taken the whole of it (#208: a refusal of about 330 KB lost
// its end on stderr, in CI's e2e oracle, while the stream log kept it).
import { spawn } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect, test } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const cli = join(here, `..`, `oracle-gaps`, `index.mjs`)
const scratch: Array<string> = []
afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

// The e2e driver's environment (gap-report-oracle's cleanEnv), with no state
// from this Vitest worker.
const cleanEnv = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !name.startsWith(`VITEST`) &&
        !name.startsWith(`ORACLE_`) &&
        name !== `TEST` &&
        name !== `NODE_ENV`,
    ),
  )

test(`a refusal larger than a pipe's buffer reaches a slow reader of stderr whole`, async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `gap-relay-`)))
  scratch.push(dir)
  const pkg = join(dir, `pkg`)
  // A Vitest whose load throws a long error, as the e2e oracle's brokenVitest
  // fault does: the refusal is one line of about 330 KB.
  mkdirSync(join(pkg, `src`), { recursive: true })
  mkdirSync(join(pkg, `node_modules`, `vitest`), { recursive: true })
  writeFileSync(
    join(pkg, `package.json`),
    `${JSON.stringify({ name: `p`, type: `module` })}\n`,
  )
  writeFileSync(
    join(pkg, `src`, `double.ts`),
    `export const double = (n: number) => n * 2\n`,
  )
  writeFileSync(
    join(pkg, `node_modules`, `vitest`, `package.json`),
    `${JSON.stringify({ name: `vitest`, type: `module`, exports: { './node': `./node.mjs` } })}\n`,
  )
  writeFileSync(
    join(pkg, `node_modules`, `vitest`, `node.mjs`),
    [
      `const log = Array.from({ length: 8000 }, (_, i) => \`  step \${i} of the vitest build failed\`)`,
      `throw new Error(\`vitest failed to load: its build is incomplete\\n\${log.join('\\n')}\`)`,
      ``,
    ].join(`\n`),
  )
  const out = join(dir, `out`)
  const run = spawn(
    process.execPath,
    [cli, `--package`, pkg, `--source`, `src/double.ts`, `--out`, out],
    { stdio: [`ignore`, `pipe`, `pipe`], env: cleanEnv() },
  )
  run.stdout.resume()
  // The slow reader: stderr is read only once the CLI has exited, or after
  // 3 s, whichever is first. A CLI that waits for its reader does not exit
  // before then.
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 3000)
    run.once(`exit`, () => {
      clearTimeout(timer)
      resolve()
    })
  })
  let stderr = ``
  run.stderr.setEncoding(`utf8`)
  run.stderr.on(`data`, (chunk: string) => (stderr += chunk))
  await new Promise((resolve) => run.once(`close`, resolve))
  const log = readFileSync(join(out, `stream.log`), `utf8`)
  expect(run.exitCode).toBe(2)
  expect(log).toContain(`step 7999 of the vitest build failed`)
  expect(log.length).toBeGreaterThan(300_000)
  // Compared by length first, so a failure does not print 330 KB twice.
  expect(stderr.length).toBe(log.length)
  expect(stderr === log).toBe(true)
}, 60_000)
