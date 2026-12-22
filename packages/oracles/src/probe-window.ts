/** A history's bound probe record, open until its driver settles. */
export interface ProbeWindow {
  bound: ReadonlySet<string>
  reached: Set<string>
  entered: Set<string>
  open: boolean
}

/** A new driver starts with an open, empty record of its bound names. */
export function createProbeWindow(bound?: Iterable<string>): ProbeWindow {
  return {
    bound: new Set(bound),
    reached: new Set(),
    entered: new Set(),
    open: true,
  }
}

/** Record an open bound call; return whether the call owes a late report. */
export function recordProbe(
  window: ProbeWindow | undefined,
  name: string,
  condition: unknown,
): boolean {
  if (!window?.bound.has(name)) return false
  if (!window.open) return true
  window.reached.add(name)
  if (condition) window.entered.add(name)
  return false
}
