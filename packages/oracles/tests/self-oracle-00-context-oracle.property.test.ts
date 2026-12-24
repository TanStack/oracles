/**
 * Every real receiving request uses its current source manifest and mutation
 * context, even when a previous request warmed the same Vitest session. This
 * oracle owns source forwarding through the host, client and worker.
 *
 * ```ts
 * runPersistentProcess({ ...request, context: first }) // → first source and task
 * runPersistentProcess({ ...request, context: second }) // → second context through cached source
 * runPersistentProcess({ ...request, context: null }) // → original disk source
 * ```
 * For every authored request sequence, the receiving value comes from its
 * supplied manifest and active mutation, and native hits retain that request's
 * task, including an authored test failure. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent
 * real Vitest preserves source isolation and mutation ownership.
 *
 * The same source file is requested with no active change, an active change,
 * and no manifest, in both change orders, and with rewritten manifest contents.
 * Two files allocate every native and Vite-normalized sequence once, sharing
 * this model and check. The native file calibrates their common checker.
 * Inputs alone predict its value and cumulative native hit tasks.
 * The real worker writes the report and
 * native telemetry; its normal result also retains signal, stderr and a
 * planned direct stdout marker. A changed task calibrates the comparison. This short
 * receiving witness complements the genuine CLI comparison without making
 * its six unrelated requests prerequisites for source-forwarding judgment.
 * Limits: one mutation site, a string companion source, three requests in
 * normal isolation, and the installed Vitest Node host. Transport faults
 * and changes to the owning outer task have separate checkpoints.
 */
import { registerHostContext } from './oracle-property-self-oracle-context.js'

registerHostContext({
  paths: `native`,
  owns: [
    `tests/oracle-property-self-oracle-runtime.mjs`,
    `tests/oracle-property-self-oracle-runtime-client.ts`,
    `tests/oracle-property-self-oracle-runtime-worker.mjs`,
  ],
})
