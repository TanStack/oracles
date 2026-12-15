import focused from './vitest.logical-self.config.mjs'

// Validate every unit of these edited files, including the loader properties
// that the short logical feedback loop does not select.
export default {
  ...focused,
  test: { ...focused.test, testNamePattern: undefined },
}
