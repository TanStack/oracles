/**
 * This share judges oracleProperty's test registrations and reported
 * outcomes: a failing history keeps its law and checkpoint, replay selects
 * the authored input, and only bound probes determine reach. It owns the
 * framework and the fixture's forwarding hooks for the histories below.
 *
 * ```ts
 * oracleProperty({ id, owns, law, histories, model, driver, check }) // → campaigns, fixed histories, calibrations and determinism tests
 * oracleProperty({ ...options, predict, histories: boundStates }) // → reach agrees with predictions for bound probes
 * ```
 * The shared suite supplies the complete laws, grammar, independent model,
 * driver and check. This file registers one bounded share; the allocation
 * oracle checks preservation of all histories, calibrations and required
 * states. The authored seed and base budgets stay in every share; the generated run budget belongs to one share.
 * The separate real CLI suite witnesses the host premises.
 */
import { registerFrameworkPartition } from './oracle-property-self-oracle-suite.js'

registerFrameworkPartition({
  file: import.meta.url,
  owns: [
    `src/oracle-property.ts`,
    `tests/oracle-property-self-oracle-fixture.ts#installSyntheticHooks`,
  ],
})
