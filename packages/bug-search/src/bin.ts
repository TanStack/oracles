#!/usr/bin/env node
// The bug-search command: everything it does is `run`'s, in cli.ts.
import { run } from './cli.ts'

await run(process.argv.slice(2), process)
