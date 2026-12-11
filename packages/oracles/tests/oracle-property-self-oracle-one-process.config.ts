import { mergeConfig } from 'vitest/config'
import { BaseSequencer } from 'vitest/node'
import { testConfig } from '../vite.config'
import type { TestSpecification } from 'vitest/node'

// The self-oracle's children that need one process for several files (the
// registration-warning probe: an id registered in two files, which the
// framework allows, while two in one file fail its load). The runner gives
// them one worker without isolation, and this sequencer collects the files
// in path order, so a probe decides which registration comes first.
class ByPath extends BaseSequencer {
  override sort(files: Array<TestSpecification>) {
    return Promise.resolve(
      [...files].sort((a, b) =>
        a.moduleId < b.moduleId ? -1 : a.moduleId > b.moduleId ? 1 : 0,
      ),
    )
  }
}

export default mergeConfig(testConfig, {
  test: { sequence: { sequencer: ByPath } },
})
