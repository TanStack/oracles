/** The production side of the native-model example. Its specification is separate. */
export function createCounter() {
  let count = 0
  return {
    increment() {
      count = count === 2 ? 0 : count + 1
      return count
    },
    reset() {
      count = 0
      return count
    },
  }
}
