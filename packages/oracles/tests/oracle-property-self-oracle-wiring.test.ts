/**
 * The shared framework model and check receive one suite through the real
 * Vitest CLI. It supplies native Promise, pre-import fake clock and bounded
 * clock premises for the persistent real Vitest host.
 *
 * ```ts
 * oracleProperty(options) // → the framework contract under the real CLI
 * ```
 */
import { oracleProperty } from '../dist/esm/oracle-property.js'
import { frameworkWiringOptions } from './oracle-property-self-oracle-suite.js'

oracleProperty({
  ...frameworkWiringOptions(),
  owns: [`src/oracle-property.ts`],
})
