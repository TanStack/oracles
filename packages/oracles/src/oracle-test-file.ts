import { expect } from 'vitest'

/**
 * The running test file, as Vitest names it, or none outside a test file. A
 * guarded replay counts only a run in the file it names (an id names one law
 * in its file: maintainer decision, 2026-12-10).
 */
export function runningTestFile(): string | undefined {
  try {
    return expect.getState().testPath ?? undefined
  } catch {
    return undefined
  }
}
