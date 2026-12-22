// Only a file at this reserved name can be earlier coverage. Preserve a
// conflicting directory and return its collision signal to the writer.
import { lstatSync, rmSync } from 'node:fs'
import { join } from 'node:path'

export function clearCoverage(out) {
  const path = join(out, 'coverage.json')
  if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return true
  rmSync(path, { force: true })
}
