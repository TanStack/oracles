// One invocation's report files. Coverage is collected by the first pass;
// the completed check supplies its results and rendered summary.
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function reportArtifacts(out) {
  const path = join(out, 'coverage.json')
  rmSync(path, { force: true })
  let coverage
  return {
    coverage(data) {
      coverage = JSON.stringify(data, null, 2) + '\n'
    },
    complete(results, summary) {
      writeFileSync(join(out, 'results.json'), results)
      writeFileSync(join(out, 'summary.md'), summary)
      if (coverage !== undefined) writeFileSync(path, coverage)
    },
  }
}
