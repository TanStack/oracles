// A detached producer collects report data; only its owning client publishes.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { clearCoverage } from './coverage-file.mjs'
import { Refusal } from './ending.mjs'

export function reportArtifacts(out) {
  const conflict = out !== undefined && clearCoverage(out)
  let coverage, result
  return {
    coverage(data) {
      coverage = JSON.stringify(data, null, 2) + '\n'
    },
    complete(results, summary, prepared = coverage) {
      if (conflict && prepared !== undefined)
        throw new Refusal(
          'coverage.json is a directory, so this check cannot write its coverage file',
          'Move the conflicting coverage.json directory, or choose another --out directory.',
        )
      result = {
        results,
        summary,
        ...(prepared === undefined ? {} : { coverage: prepared }),
      }
      if (out !== undefined) {
        writeFileSync(join(out, 'results.json'), results)
        writeFileSync(join(out, 'summary.md'), summary)
        if (prepared !== undefined)
          writeFileSync(join(out, 'coverage.json'), prepared)
      }
    },
    get result() {
      return result
    },
  }
}
