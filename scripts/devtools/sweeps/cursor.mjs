// TanStack DB's cursor.filtered-bounded-scan. Use all 64 distinct ranks,
// ordered by their six-bit reversal as in the oracle's large construction.
function reverse6(i) {
  return Number.parseInt(
    i.toString(2).padStart(6, '0').split('').reverse().join(''),
    2,
  )
}

// Same permutation across limits, with a new seed for each size and replicate.
function shuffle(ranks, seed) {
  let x = seed
  for (let i = ranks.length - 1; i > 0; --i) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    const j = Math.floor((x / 4294967296) * (i + 1))
    ;[ranks[i], ranks[j]] = [ranks[j], ranks[i]]
  }
  return ranks
}

export default function* cursor(id) {
  if (id !== 'cursor.filtered-bounded-scan') return
  for (let m = 0; m <= 64; m++) {
    const ranks = Array.from({ length: m }, (_, i) => i)
    const orders = [
      ['Ascending', ranks],
      ['Descending', ranks.slice().reverse()],
      ['Bit-reversed', ranks.slice().sort((a, b) => reverse6(a) - reverse6(b))],
    ]
    if (m <= 8 || m % 4 === 0)
      for (let run = 1; run <= 5; run++)
        orders.push([
          'Shuffle ' + run,
          shuffle(ranks.slice(), 42 + m * 257 + run * 65537),
        ])
    for (const [order, pattern] of orders)
      for (const limit of [1, 2, 3])
        yield {
          name: order + ' · m=' + m + ' · k=' + limit,
          history: {
            term: { direction: 'asc', nulls: 'first' },
            computed: false,
            filter: 'none',
            limit,
            requestedLimit: 1,
            changes: [],
            rows: pattern.map((rank, key) => ({
              key,
              rank,
              tag: 'x',
              extra: 1,
            })),
          },
        }
  }
}
