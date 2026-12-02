import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { version as vitestVersion } from 'vitest/package.json'
import { drawn, histories } from '../oracle-gaps/gap-report-model-oracle.mjs'

// The generator rule (coordinator decision, 2026-11-13): a new field of the
// gap oracle's history grammar is drawn last, so a fixed seed keeps the
// history it had. fast-check draws a record's fields in order, so a field
// inserted before another changes every later field's draws, and a fixed
// seed's counterexample, reach, and replay no longer mean what they did.
// This canary draws the first histories of the fixed seed and compares each
// field's fingerprint with the committed lists (history-fingerprint.json),
// whose first fields are main's: once for the drawn record, and once for
// the histories that the oracle takes, after the grammar's own mapping, so
// a mapping that folds a new field into an old one shows too. A new field
// goes at the end of the grammar and gets its own line at the end of each
// list; no earlier line changes. A constant field that becomes drawn
// (randomness wins for new fields, maintainer decision, 2026-11-16) changes
// its own line and the lines of the fields drawn after it, and no earlier
// one. It guards the fields' draws, not the
// resolved plans: a new field may still change what a plan does (the plan
// takes `laterSteps` after a history's steps). The default fixed-seed
// campaign draws 2 histories; since `warmReplaced`, `testRoot` and
// `loadPlugin` are drawn, those resolve with these fields' draws. Under M
// "Randomness wins" (2026-11-16) a new field that changes what runs is drawn,
// so the fields after it shift: the PR that adds it records the lists anew
// and reports the fixed seed's reach states lost and gained (#99 drew the
// deterministic-cuts fields and appended `heavy`).
const FIXED_SEED = 20261105
const DRAWS = 500
// The constructed-only test fields: constants in every drawn test record,
// which no generated history sets. Since M "Randomness wins" (2026-11-16)
// only a field that switches a test-only hook stays one (`pendingIo`). The
// deterministic-cuts fields (`slowMs`, `loops`, `timerWait`, `pulse`,
// `caughtVerdict`, `flakyHang`, `catchesBudget`, `callWork`) are drawn, and
// their draws shifted the later fields' lines (recorded anew). A test's record
// hashes without the constructed fields, and each one is recorded as its own
// line after the others, with its neutral value checked.
const CONSTRUCTED_TEST_FIELDS = [`pendingIo`]
const NEUTRAL_TEST_VALUES: Record<string, unknown> = {
  pendingIo: null,
}
type Sample = Record<string, unknown>

const hashOf = (value: unknown): string =>
  createHash(`sha1`).update(JSON.stringify(value)).digest(`hex`).slice(0, 16)

const fingerprints = (
  arbitrary: fc.Arbitrary<unknown>,
): Array<[string, string]> => {
  // Each history is a record of its fields, read here by name.
  const samples = fc.sample(arbitrary, {
    seed: FIXED_SEED,
    numRuns: DRAWS,
  }) as Array<Sample>
  const testsOf = (history: Sample) => history.tests as Array<Sample>
  const withoutConstructed = (record: Sample) =>
    Object.fromEntries(
      Object.entries(record).filter(
        ([key]) => !CONSTRUCTED_TEST_FIELDS.includes(key),
      ),
    )
  const lines: Array<[string, string]> = Object.keys(samples[0] ?? {}).map(
    (key) => [
      key,
      hashOf(
        samples.map((history) =>
          key === `tests`
            ? testsOf(history).map(withoutConstructed)
            : history[key],
        ),
      ),
    ],
  )
  for (const field of CONSTRUCTED_TEST_FIELDS) {
    const values = samples.flatMap((history) =>
      testsOf(history).map((record) => record[field]),
    )
    // Generated tests hold the neutral value: only a constructed history sets it.
    expect(values.every((value) => value === NEUTRAL_TEST_VALUES[field])).toBe(
      true,
    )
    lines.push([`tests.${field}`, hashOf(values)])
  }
  return lines
}

describe(`the gap oracle's history grammar`, () => {
  test(`draws each recorded field as it was, and new fields only after them`, () => {
    const recorded = JSON.parse(
      readFileSync(
        new URL(`../oracle-gaps/history-fingerprint.json`, import.meta.url),
        `utf8`,
      ),
    ) as Record<`drawn` | `histories`, Array<[string, string]>>
    for (const [kind, arbitrary] of [
      [`drawn`, drawn],
      [`histories`, histories],
    ] as const) {
      const current = fingerprints(arbitrary)
      expect(current.slice(0, recorded[kind].length)).toEqual(recorded[kind])
      // A field added at the end is recorded at the end of the list too.
      expect(current.map(([key]) => key)).toEqual(
        recorded[kind].map(([key]) => key),
      )
    }
  })

  // The constructed histories of the end-to-end gap oracle, in the order the
  // oracle registers them: each one is built from the fixed seed and its index
  // (`seed + index`), so a history inserted before a recorded one changes every
  // later history's draw. The register's rule (C-6, ratified) appends new
  // constructed histories at the end. The recorded names are the list the
  // oracle registered on main, with any entry a pull request renamed in place
  // (a rename keeps its index, so no base moves; #90 renamed the witness
  // sequence's first half). The current list must begin with them, so a new
  // name can only follow. The canary cannot see an edit to its own record:
  // it guards an insertion only while a review keeps the record to main's.
  // The gap oracle loads under Vitest 4; the Vitest 5 job runs no gap oracle
  // (its listing finds no suite in this file), so the canary runs there only
  // where the file loads.
  const gapOracleLoads = Number(vitestVersion.split(`.`)[0]) < 5
  test.skipIf(!gapOracleLoads)(
    `appends new constructed histories, and never inserts one before a recorded one`,
    () => {
      const recorded = JSON.parse(
        readFileSync(
          new URL(`../oracle-gaps/constructed-order.json`, import.meta.url),
          `utf8`,
        ),
      ) as { constructed: Array<string> }
      // Vitest writes the listing to a file, so no package manager's stdout
      // line can reach the JSON (as pr-shards.mjs does).
      const dir = mkdtempSync(join(tmpdir(), `constructed-order-`))
      let tests: Array<{ name: string }>
      try {
        const file = join(dir, `list.json`)
        const packageDir = dirname(
          createRequire(import.meta.url).resolve(`vitest/package.json`),
        )
        const listing = spawnSync(
          process.execPath,
          [
            join(packageDir, `vitest.mjs`),
            `list`,
            `--json=${file}`,
            `--config`,
            `oracle-gaps/vitest.config.mjs`,
            `gap-report-oracle`,
          ],
          {
            cwd: fileURLToPath(new URL(`..`, import.meta.url)),
            encoding: `utf8`,
            maxBuffer: 64 * 1024 * 1024,
          },
        )
        expect(listing.status, listing.stderr).toBe(0)
        tests = JSON.parse(readFileSync(file, `utf8`)) as Array<{
          name: string
        }>
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
      const unit = `oracle-gaps.report > fixed seed ${FIXED_SEED}: `
      const current = tests
        .map(({ name }) => name)
        .filter((name) => name.startsWith(unit))
        .map((name) => name.slice(unit.length))
        .filter((name) => name !== `generated`)
      expect(current.slice(0, recorded.constructed.length)).toEqual(
        recorded.constructed,
      )
    },
  )

  // The deterministic-cuts fields that change what runs are drawn, each only
  // where it can run (M, 2026-11-16, "Randomness wins"; R54): `flakyHang` on a
  // flaky test, `catchesBudget` and `caughtVerdict` on a judging test, and
  // `callWork` at a cost small enough that a drawn copy stays inside the
  // backstop: 2,000 or 20,000 iterations a call, the larger only in a test with
  // no loop. `failingLawHangs` is drawn only where a failing law calls
  // production once, the one call whose trace the emitter's hang reads. The
  // draws must take each value somewhere in the sample, so a constant fails
  // here.
  test(`draws the deterministic-cuts fields only where they can run`, () => {
    const CALL_WORK_LARGE = 20000
    const CALL_WORK_SMALL = 2000
    const seen = {
      flakyHang: 0,
      catchesBudget: 0,
      caughtVerdict: 0,
      callWork: 0,
      failingLawHangs: 0,
    }
    for (const seed of [FIXED_SEED, 1, 2]) {
      const records = fc.sample(drawn, { seed, numRuns: DRAWS }) as Array<{
        failingLaw: string
        failingLawCalls: string
        failingLawHook: string
        failingLawHangs: boolean
        tests: Array<Record<string, unknown>>
      }>
      for (const record of records)
        if (record.failingLawHangs) {
          expect(record.failingLaw).not.toBe(`none`)
          expect(record.failingLawCalls).toBe(`once`)
          expect(record.failingLawHook).not.toBe(`beforeAll`)
          seen.failingLawHangs += 1
        }
      for (const record of records)
        for (const t of record.tests) {
          if (t.flakyHang) {
            expect(t.flaky).toBe(true)
            seen.flakyHang += 1
          }
          if (t.catchesBudget) {
            expect(t.judges).toBe(true)
            seen.catchesBudget += 1
          }
          if (t.caughtVerdict) {
            expect(t.judges).toBe(true)
            seen.caughtVerdict += 1
          }
          if (t.callWork) {
            expect([Number(t.callWork) <= CALL_WORK_LARGE, t.loops]).toEqual([
              true,
              Number(t.callWork) > CALL_WORK_SMALL ? 0 : t.loops,
            ])
            seen.callWork += 1
          }
        }
    }
    for (const [field, count] of Object.entries(seen))
      expect([field, count > 0]).toEqual([field, true])
  })

  // Randomness wins for new fields (maintainer decision, 2026-11-16; v21.2
  // R54, I16): a field that changes what a history runs is drawn, except that
  // no drawn field switches a test-only hook on. The hooks are read off what
  // the driver would set for a history, by value, here, not from the model,
  // so a model that starts to draw one fails:
  // - its constant hook fields hold their neutral values (#57's among them);
  // - no step arms a daemon pause: `dieMidCheck` sets ORACLE_GAPS_TEST_PAUSE_AT
  //   (daemon-reply), _PAUSE_MARK, _SERVED_MARK, _WAIT_MS and _WAIT_MARK, and
  //   `resetBeforeRead` sets ORACLE_GAPS_TEST_PAUSE_AT (daemon-read),
  //   _PAUSE_ARM and _SERVED_MARK; `pauseEngages` only disarms those, so it is
  //   no neutral value of its own;
  // - no stop switches a hook: a stop after the completed line holds the run's
  //   exit (ORACLE_GAPS_TEST_HOLD_UNTIL), and a stop while the config warms
  //   waits at the warm probe (ORACLE_GAPS_TEST_WARM_PROBE); on win32 the
  //   driver runs a stop through the test stop file (ORACLE_GAPS_TEST_STOP)
  //   only for a history that sets `hookStops`.
  // It reads `histories`, the histories the oracle takes, at three seeds, and
  // the drawn records, which hold no stop after the completed line at all.
  // `loadPlugin` is fixture text (LOAD_PLUGIN), not a hook, so it is drawn.
  test(`draws no value that switches a test-only hook`, () => {
    const neutral: Record<string, unknown> = {
      overlap: false, // ORACLE_GAPS_TEST_HOLD_UNTIL
      spawnStop: false, // ORACLE_GAPS_TEST_STARTED
      spawnOnStart: false, // ORACLE_GAPS_TEST_PAUSE_AFTER_STARTED
      logLost: false, // ORACLE_GAPS_TEST_PAUSE_AT=note
      supervisorDeath: false, // ORACLE_GAPS_TEST_PAUSE_AT=child
      unsupervised: false, // ORACLE_GAPS_TEST_UNSUPERVISED
      tornRows: false, // ORACLE_GAPS_TEST_TORN_ROWS
      rejectBatch: 0, // ORACLE_GAPS_TEST_REJECT_BATCH
      replyHeld: false, // ORACLE_GAPS_TEST_PAUSE_AT=daemon-check, with a release
      hookStops: false, // ORACLE_GAPS_TEST_STOP on win32
      slowStart: false, // _HOLD_OVERLAP, or _PAUSE_AT=daemon-warm or daemon-replace
      shortWait: false, // ORACLE_GAPS_TEST_WAIT_MS
      holdOverlap: false, // ORACLE_GAPS_TEST_HOLD_OVERLAP (#126)
    }
    const hookSteps = [`dieMidCheck`, `resetBeforeRead`]
    const hookStops = [`after`, `warm`]
    // A test's own hook switch (#99): what is pending while it waits, which
    // switches ORACLE_GAPS_TEST_SAMPLES, ORACLE_GAPS_TEST_RUNNER_WRITE or
    // ORACLE_GAPS_TEST_RUNNER_TIMER.
    const neutralTest: Record<string, unknown> = {
      pendingIo: null,
    }
    for (const seed of [FIXED_SEED, 1, 2]) {
      const samples = fc.sample(histories, { seed, numRuns: DRAWS }) as Array<
        Record<string, unknown> & {
          steps: Array<string> | null
          stopRuns: Array<{ when: string }>
          tests: Array<Record<string, unknown>>
        }
      >
      for (const history of samples) {
        for (const [field, value] of Object.entries(neutral))
          expect([field, history[field]]).toEqual([field, value])
        for (const t of history.tests)
          for (const [field, value] of Object.entries(neutralTest))
            expect([`tests.${field}`, t[field]]).toEqual([
              `tests.${field}`,
              value,
            ])
        for (const step of history.steps ?? [])
          expect(hookSteps).not.toContain(step)
        for (const stop of history.stopRuns)
          expect(hookStops).not.toContain(stop.when)
      }
      const records = fc.sample(drawn, { seed, numRuns: DRAWS }) as Array<{
        stopRuns: Array<{ when: string }>
      }>
      for (const record of records)
        for (const stop of record.stopRuns) expect(stop.when).not.toBe(`after`)
    }
  })

  // A drawn stop never aborts (I16; M 2026-11-12 "Randomness wins for new
  // fields"; M-25): the CLI's abort hook (ORACLE_GAPS_TEST_ABORT_AT) is switched
  // on only by a constructed history with `hookStops`. A generated law over the
  // histories the oracle takes, at the fixed seed and at the random seeds of the
  // open counterexamples (#202, #203, #205, #184), so a model that draws an
  // abort again fails here whichever seed would reach it. The drawn records are
  // checked too: they hold no abort at all. It samples 28,000 histories, which
  // can pass Vitest's 5 s default on a loaded machine, so it has its own limit.
  test(`draws no abort stop unless the history sets hookStops`, () => {
    for (const seed of [
      FIXED_SEED,
      215206945,
      863655198,
      1690128638,
      1606566214,
      1,
      2,
    ]) {
      const taken = fc.sample(histories, { seed, numRuns: 2000 }) as Array<{
        hookStops: boolean
        stopRuns: Array<{ when: string }>
      }>
      for (const history of taken)
        for (const stop of history.stopRuns)
          if (stop.when === `abort`) expect(history.hookStops).toBe(true)
      const records = fc.sample(drawn, { seed, numRuns: 2000 }) as Array<{
        stopRuns: Array<{ when: string }>
      }>
      for (const record of records)
        expect(record.stopRuns.map((stop) => stop.when)).not.toContain(`abort`)
    }
  }, 120_000)
})
