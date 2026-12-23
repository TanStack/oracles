// Bounded Myers search. At each edit distance retain only the furthest
// position on each diagonal. Carry the short edit script for rendering.
function edits(a, b) {
  let frontier = [{ i: 0, j: 0, steps: [] }]
  let budget = 250000
  for (let distance = 0; distance <= 64; distance++) {
    const next = new Map()
    for (const path of frontier) {
      let { i, j } = path
      while (i < a.length && j < b.length && a[i] === b[j]) {
        if (--budget < 0) return
        i++
        j++
      }
      if (i === a.length && j === b.length) return path.steps
      function advance(x, y) {
        const key = x - y
        if (next.get(key)?.i >= x) return
        next.set(key, {
          i: x,
          j: y,
          steps: [...path.steps, { i, j, remove: x > i }],
        })
      }
      if (i < a.length) advance(i + 1, j)
      if (j < b.length) advance(i, j + 1)
    }
    frontier = next.values()
  }
}

// Plain text only. Escape each line at the HTML boundary.
export function sourceDiff(before, after) {
  if (before === after) return []
  const lines = (s) => (s ? s.replace(/\n$/, '').split('\n', 50001) : [])
  const a = lines(before),
    b = lines(after)
  const steps = a.length <= 50000 && b.length <= 50000 && edits(a, b)
  if (!steps)
    return [
      { kind: 'skip', text: 'Source changed. Diff exceeds the preview limit.' },
    ]
  const out = []
  function emit(kind, text, before, after) {
    out.push({
      kind,
      before,
      after,
      text:
        text.length > 1024 ? text.slice(0, 1024) + '… (line clipped)' : text,
    })
  }
  let i = 0,
    j = 0
  function context(end) {
    while (i < end) {
      emit('same', a[i], i + 1, j + 1)
      i++
      j++
    }
  }
  for (const step of steps) {
    if (out.length) context(Math.min(step.i, i + 2))
    if (step.i - i > 2) {
      const omitted = step.i - i - 2
      if (out.length)
        emit(
          'skip',
          omitted +
            (omitted === 1
              ? ' unchanged line omitted'
              : ' unchanged lines omitted'),
        )
      i = step.i - 2
      j = step.j - 2
    }
    context(step.i)
    if (step.remove) {
      emit('remove', a[i], i + 1)
      i++
    } else {
      emit('add', b[j], undefined, j + 1)
      j++
    }
  }
  if (steps.length) context(Math.min(a.length, i + 2))
  if (before && after && before.endsWith('\n') !== after.endsWith('\n'))
    emit(
      'skip',
      after.endsWith('\n') ? 'Final newline added' : 'Final newline removed',
    )
  return out
}
