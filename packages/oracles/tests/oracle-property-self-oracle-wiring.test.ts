/**
 * The shared framework model and check receive one suite through the real
 * Vitest CLI. It supplies native Promise, pre-import fake clock and bounded
 * clock premises for the controlled source host.
 *
 * ```ts
 * oracleProperty(options) // → the framework contract under the real CLI
 * ```
 */
import { registerFrameworkWiring } from './oracle-property-self-oracle-suite.js'

registerFrameworkWiring({ owns: [`src/oracle-property.ts`] })
