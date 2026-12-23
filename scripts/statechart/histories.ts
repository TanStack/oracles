import { append, isRecord, must, show } from './compiler/ir.ts'
import type { Graph } from './compiler/ir.ts'

type Choice = { action: string; to: string; step?: number }

// Replay against concrete IDs before any labels are merged. Each frame must
// identify one destination without using later observations to break a tie.
export function mapHistories(
  input: unknown,
  graph: Graph,
): Array<{ name: string; states: Array<string>; steps: Array<number> }> {
  if (!Array.isArray(input) || !input.length)
    throw new Error('Expected a nonempty JSON array of histories.')

  const choices = new Map<string | undefined, Array<Choice>>()
  for (const [to, state] of graph.states)
    if (state.start && !state.past)
      append(choices, undefined, { action: 'Init', to })
  for (const [step, { from, action, to }] of graph.steps.entries())
    if (!must(graph.states, to).past)
      append(choices, from, { action, to, step })

  return Array.from(input, (history: unknown, index) => {
    const label = `History[${index}]`
    if (
      !isRecord(history) ||
      typeof history.name !== 'string' ||
      !history.name.trim() ||
      Object.keys(history).some((k) => k !== 'name' && k !== 'frames')
    )
      throw new Error(`${label} must have a nonempty name and frames.`)
    const { name, frames } = history
    const at = `${label} ${JSON.stringify(name)}`
    if (!Array.isArray(frames) || !frames.length)
      throw new Error(
        `${at} needs a nonempty array of frames starting at Init.`,
      )

    const states: Array<string> = []
    const steps: Array<number> = []
    for (const [i, frame] of frames.entries()) {
      const where = `${at}, frame ${i}`
      if (
        !isRecord(frame) ||
        typeof frame.action !== 'string' ||
        !frame.action.trim() ||
        Object.keys(frame).some((k) => k !== 'action' && k !== 'vars')
      )
        throw new Error(`${where} needs an action and optional vars.`)
      const { action, vars = {} } = frame
      if (!i && action !== 'Init') throw new Error(`${where} must use Init.`)
      if (
        !isRecord(vars) ||
        Object.values(vars).some((v) => typeof v !== 'string')
      )
        throw new Error(
          `${where} vars must map variable names to TLA+ display strings.`,
        )

      const expected = Object.entries(vars)
      const outgoing = choices.get(states.at(-1)) ?? []
      const matches = outgoing.filter((edge) => {
        if (edge.action !== action) return false
        const actual = must(graph.states, edge.to).vars
        return expected.every(
          ([k, v]) => Object.hasOwn(actual, k) && show(actual[k]) === v,
        )
      })
      if (!matches.length)
        throw new Error(
          `${where} has no in-bounds match for ${JSON.stringify(action)} with the supplied vars.`,
        )
      if (matches.length > 1)
        throw new Error(
          `${where} is ambiguous. ${matches.length} destinations match ${JSON.stringify(action)}. Supply more vars.`,
        )
      const { to, step } = matches[0]
      states.push(to)
      if (step !== undefined) steps.push(step)
    }
    return { name, states, steps }
  })
}
