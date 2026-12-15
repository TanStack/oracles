// Shared semantics for Vitest and instrumented Node subprocesses.
module.exports = function mutationSwitch({
  active,
  hit,
  infect,
  operand = (_id, _a, _b) => {},
  outcome,
}) {
  const callRuns = new Map()
  let shortCircuited
  const NO_ARGUMENTS = Object.freeze([])
  const primitive = (value) =>
    value === null || (typeof value !== 'object' && typeof value !== 'function')
  // The > swap uses compare's >= default; a separate mapping is redundant.
  const swapped = {
    '===': `!==`,
    '!==': `===`,
    '<': `<=`,
    '<=': `<`,
    '>=': `>`,
  }
  function compare(op, a, b) {
    switch (op) {
      case `===`:
        return a === b
      case `!==`:
        return a !== b
      case `<`:
        return a < b
      case `<=`:
        return a <= b
      case `>`:
        return a > b
      default:
        return a >= b
    }
  }
  return {
    // Dispatching a whole expression is not an evaluation of any site.
    // Only the helpers inside the selected expression record reach and work.
    is: (id) => id === active,
    m(id) {
      hit(id)
      infect(id)
      return id === active
    },
    v: (value) => value,
    cmp(id, a, b, op) {
      hit(id)
      if (active === null) operand(id, a, b)
      if (
        active === null &&
        (!primitive(a) ||
          !primitive(b) ||
          compare(op, a, b) !== compare(swapped[op], a, b))
      )
        infect(id)
      return compare(id === active ? swapped[op] : op, a, b)
    },
    not(id, value) {
      hit(id)
      infect(id)
      return id === active ? value : !value
    },
    b(id, value) {
      hit(id)
      infect(id)
      return id === active ? !value : value
    },
    // A plain read in place of `?.`: the object passes on, and when its
    // mutant is active a nullish one throws, as the plain read would. A
    // nullish object is where the mutant changes the site's completion (a
    // throw where `?.` gives `undefined`), so it infects the site. `inner`
    // names the chain's earlier `?.` link: when that link short-circuited,
    // JavaScript runs no later link, so this one neither infects nor throws.
    // No code runs between a link that short-circuits and the next link's
    // helper, so the last short-circuit is that link's exactly.
    chain(id, value, inner) {
      hit(id)
      const skipped =
        typeof inner === `string`
          ? callRuns.get(inner)?.pop() === false
          : inner !== undefined && shortCircuited === inner
      shortCircuited = undefined
      if (value !== undefined && value !== null) return value
      shortCircuited = id
      if (skipped) return value
      infect(id)
      if (id === active)
        throw new TypeError(`Cannot read properties of ${value}`)
      return value
    },
    // Preserve the existing source-keyed protocol. Its reentrant and async
    // evaluation limitation remains tracked by TanStack/oracles#162.
    open(key) {
      const runs = callRuns.get(key)
      if (runs) runs.push(false)
      else callRuns.set(key, [false])
    },
    ran(key) {
      const runs = callRuns.get(key)
      if (runs?.length) runs[runs.length - 1] = true
      return NO_ARGUMENTS
    },
    // Records whether the condition was truthy or falsy, then applies a forced
    // value if one of this `if`'s two mutants is active.
    cond(idTrue, idFalse, value) {
      hit(idTrue)
      hit(idFalse)
      infect(value ? idFalse : idTrue)
      outcome(idTrue, Boolean(value))
      if (active === idTrue) return true
      if (active === idFalse) return false
      return value
    },
  }
}
