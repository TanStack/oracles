/**
 * A snapshot run's log for a driver whose runs come one after another: no other run can hold the repo's lock, so a
 * run that says it waits found one an earlier run kept. Throwing from the log ends that run with an error the law
 * sees, as soon as it says so, where it would wait forever. Every other line is dropped, or given to `then`.
 */
export const noWait =
  (then: (line: string) => void = () => {}) =>
  (line: string): void => {
    if (String(line).includes(`waiting for another snapshot run`))
      throw new Error(`a snapshot run waits for a lock that no run holds`)
    then(line)
  }
