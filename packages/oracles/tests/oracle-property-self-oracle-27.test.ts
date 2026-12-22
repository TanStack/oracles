/**
 * This file registers one bounded share of the framework's authored
 * histories and their calibrations. The shared suite owns the laws,
 * grammar, independent model, driver and checks; the partition oracle
 * enforces complete allocation and the per-file history budget.
 *
 * ```ts
 * oracleProperty(options) // → the framework contract on this file's share
 * ```
 * The same generated grammar, seeds and budgets run in every share.
 * The real CLI premise is witnessed in the separate wiring file.
 */
import { registerFrameworkPartition } from './oracle-property-self-oracle-suite.js'

registerFrameworkPartition({
  part: 27,
  owns: [
    `src/oracle-property.ts`,
    `tests/oracle-property-self-oracle-fixture.ts#installSyntheticHooks`,
  ],
})
