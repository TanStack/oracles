/**
 * This oracle owns the evidence published by the two report renderers. Given
 * classified records, they retain each gap's code or intent, key, owners,
 * changed observations, laws and error detail; excluded files and result paths
 * remain findable, and first-law totals count judged mutants, excluding probes.
 * Unowned warnings are outside the gap section, and a nonempty gap list cannot
 * claim that no gaps exist. Baseline replay text stays inside its literal fence.
 *
 * renderReport({ results: [crashedRecord], ... }) // → gap code, key and detail
 * renderStdout({ results, excluded, paths, ... }) // → owners and result path
 *
 * Authority: oracle-gaps.report-classify's existing report completeness,
 * report order, summary and stream laws; README's Detail-line error contract.
 * The model derives metadata and law frequencies from logical input rows.
 * It does not classify outcomes or call a renderer. The driver supplies real
 * renderer records and observes both texts and each standalone directive.
 * Constructions force every status, omitted optional fields, exclusions,
 * outside owners, probes and a law rejecting multiple mutants. Calibrations
 * omit a detail line, lose baseline enclosure or change a law frequency.
 * One second per campaign.
 *
 * Limits: six rows, two functions and laws, short ASCII identifiers/details,
 * and POSIX replay config names with zero to eight consecutive backticks.
 * Classification and long/control-character escaping have separate oracles.
 * Whitespace layout and arbitrary random-sampling choices are not prescribed.
 */
import fc from 'fast-check'
import {
  differs,
  oracleProperty,
  pass,
  violation,
} from '../src/oracle-property.ts'
import { messageOf, renderReport, renderStdout } from './report.mjs'

const statuses = [
  'survived',
  'killed',
  'unowned',
  'crashed',
  'framework-error',
  'setup-error',
  'random-only-kill',
  'agreement-only-kill',
  'does-not-apply',
  'blocked',
]
const survivorClasses = [
  'not-observed',
  'not-judged',
  'not-infected',
  'indeterminate',
]
const rowGrammar = fc.record({
  survivor: fc.constantFrom(...survivorClasses),
  status: fc.constantFrom(...statuses),
  fn: fc.integer({ min: 0, max: 1 }),
  probe: fc.boolean(),
  authored: fc.boolean(),
  owner: fc.constantFrom('none', 'inside', 'outside', 'both'),
  named: fc.boolean(),
  detail: fc.boolean(),
  changes: fc.integer({ min: 0, max: 2 }),
  laws: fc.uniqueArray(fc.integer({ min: 0, max: 1 }), { maxLength: 2 }),
})
const histories = fc.record({
  rows: fc.array(rowGrammar, { maxLength: 6 }),
  excluded: fc.boolean(),
  baselineFailed: fc.boolean(),
  configTicks:
    process.platform === 'win32'
      ? fc.constant(0)
      : fc.integer({ min: 0, max: 8 }),
})
const baseRow = (status) => ({
  survivor: 'not-observed',
  status,
  fn: 0,
  probe: false,
  authored: status === 'does-not-apply',
  owner: 'both',
  named: true,
  detail: true,
  changes: 2,
  laws: [0],
})
const isGap = (row) => !row.probe && !['killed', 'unowned'].includes(row.status)
const label = (i, kind) => `${kind}_${i}`
function model(h) {
  return {
    gaps: h.rows.flatMap((r, i) =>
      isGap(r)
        ? [
            {
              i,
              key: label(i, 'key'),
              detail: r.detail ? label(i, 'cause') : undefined,
              changes: Array.from(
                { length: r.changes },
                (_, n) => `observation_${i}_${n}`,
              ),
              laws: r.laws.map((n) => `gap_${i}_law_${n}`),
              intent: r.authored || r.status === 'does-not-apply',
              fn: r.fn,
              owner: r.owner,
            },
          ]
        : [],
    ),
    lawCounts: Object.fromEntries(
      [0, 1]
        .map((n) => [
          `law_${n}`,
          h.rows.filter(
            (r) => !r.probe && r.status === 'killed' && r.laws.includes(n),
          ).length,
        ])
        .filter(([, n]) => n > 0),
    ),
    total: h.rows.length,
    killed: h.rows.filter((r) => !r.probe && r.status === 'killed').length,
    unowned: h.rows.filter((r) => !r.probe && r.status === 'unowned').length,
    unownedKeys: h.rows.flatMap((r, i) =>
      !r.probe && r.status === 'unowned' ? [label(i, 'key')] : [],
    ),
    crashed: h.rows.filter((r) => !r.probe && r.status === 'crashed').length,
  }
}
function driver(h, observe) {
  try {
    const results = h.rows.map((r, i) => ({
      id: `row${i}`,
      source: `src/file${r.fn}.mjs`,
      function: `read${r.fn}`,
      key: label(i, 'key'),
      line: i + 1,
      operator: 'delete-call',
      original: `operation_${i}()`,
      replacement: `replacement_${i}()`,
      outcome: r.status,
      ...(r.status === 'survived' ? { class: r.survivor } : {}),
      probeGuard: r.probe,
      authored: r.authored || r.status === 'does-not-apply',
      intent: label(i, 'intent'),
      author: 'evidence control',
      oracleFiles:
        r.owner === 'none'
          ? undefined
          : [
              ...(['inside', 'both'].includes(r.owner)
                ? ['/pkg/owner.oracle.property.test.mjs']
                : []),
              ...(['outside', 'both'].includes(r.owner)
                ? ['/outside/other.oracle.property.test.mjs']
                : []),
            ],
      by: r.named ? [`file > failure_${i}`] : undefined,
      detail: r.detail ? label(i, 'cause') : undefined,
      changedTests: r.changes
        ? Array.from(
            { length: r.changes },
            (_, n) => `file > observation_${i}_${n}`,
          )
        : undefined,
      laws: r.laws.length
        ? r.laws.map((n) =>
            r.status === 'killed' ? `law_${n}` : `gap_${i}_law_${n}`,
          )
        : undefined,
      blockedBy: [`file > blocked_${i}`],
    }))
    const common = {
      results,
      run: { id: 'evidence-run', inputs: 'evidence-inputs' },
      excluded: h.excluded
        ? ['excluded-one.test.mjs', 'excluded-two.test.mjs']
        : [],
      baseline: h.baselineFailed
        ? [
            {
              file: 'baseline.oracle.property.test.mjs',
              failure: 'controlled load failure',
              tests: [],
              laws: [],
            },
          ]
        : [],
      // Replay commands quote literal filenames, including newlines on POSIX.
      // A backtick-only line is therefore a real fence-closing premise.
      config:
        h.configTicks > 0
          ? 'config-begin\n' + '`'.repeat(h.configTicks) + '\nconfig-end.mjs'
          : undefined,
    }
    observe('report', {
      markdown: renderReport(common),
      stdout: renderStdout({
        ...common,
        pkg: '/pkg',
        paths: {
          report: 'output/summary.md',
          results: 'output/results.json',
          out: 'output',
        },
      }),
      messages: results.map((r) =>
        isGap({ status: r.outcome, probe: r.probeGuard })
          ? messageOf(r)
          : undefined,
      ),
    })
  } catch (error) {
    observe('report', { error: String(error) })
  }
}
const constructed = [
  ...(process.platform === 'win32'
    ? []
    : [3, 5].map((configTicks) => ({
        name: 'baseline replay with ' + configTicks + ' backticks',
        enters: ['baseline replay backticks'],
        build: (h) => ({ ...h, baselineFailed: true, configTicks }),
      }))),
  ...statuses.map((status) => ({
    name: 'status ' + status,
    enters: ['status ' + status],
    build: (h) => ({ ...h, rows: [baseRow(status)] }),
  })),
  {
    name: 'excluded ordinary files',
    enters: ['excluded ordinary files'],
    build: (h) => ({ ...h, excluded: true }),
  },
  {
    name: 'probe is not a kill',
    enters: ['probe record'],
    build: (h) => ({ ...h, rows: [{ ...baseRow('killed'), probe: true }] }),
  },
  {
    name: 'multiple mutants under one law',
    enters: ['repeated law'],
    build: (h) => ({ ...h, rows: [baseRow('killed'), baseRow('killed')] }),
  },
  {
    name: 'optional metadata absent',
    enters: ['optional metadata absent'],
    build: (h) => ({
      ...h,
      rows: [
        {
          ...baseRow('crashed'),
          owner: 'none',
          named: false,
          detail: false,
          laws: [],
          changes: 0,
        },
      ],
    }),
  },
  {
    name: 'no records',
    enters: ['no records'],
    build: (h) => ({ ...h, rows: [] }),
  },
  ...survivorClasses.map((survivor) => ({
    name: 'partial ' + survivor,
    enters: ['partial ' + survivor],
    build: (h) => ({
      ...h,
      rows: [
        {
          ...baseRow('survived'),
          survivor,
          named: false,
          detail: false,
          owner: 'none',
          laws: [],
          changes: 0,
        },
      ],
    }),
  })),
]
function gapBlock(markdown, key) {
  const at = markdown.indexOf(`Key: ${key}`)
  const found = at >= 0 ? at : markdown.indexOf(key)
  if (found < 0) return ''
  const start = markdown.lastIndexOf('\n- **', found) + 1
  return markdown.slice(start).split(/\n(?=- \*\*|#{1,6} )/)[0]
}
// Baseline diagnostics are literal text in the Markdown report. Accept any
// valid fence long enough to enclose them, rather than production's particular
// choice of fence length. Missing fencing is not an alternative spelling.
function baselineEnclosed(markdown) {
  const section = markdown.split('## Baseline\n')[1]?.split('\n## ')[0]
  if (section === undefined) return false
  const lines = section.split('\n')
  const start = lines.findIndex((line) =>
    /^ {0,3}(`{3,}|~{3,})[^`~]*$/.test(line),
  )
  if (start < 0) return false
  const opening = lines[start].trimStart().match(/^(`+|~+)/)[0]
  const closing = new RegExp(`^ {0,3}${opening[0]}{${opening.length},} *$`)
  const end = lines.findIndex((line, i) => i > start && closing.test(line))
  return (
    end > start &&
    lines.slice(end + 1).every((line) => line.trim() === '') &&
    lines
      .slice(start + 1, end)
      .some((line) => line.startsWith('oracle-gaps: baseline '))
  )
}
// Section membership is semantic: a warning under "Gaps" mislabels it. An
// empty warning section or a missing "None." line still remains a free choice.
function gapSection(markdown) {
  const body = markdown.split('\n## Gaps\n')[1]
  if (body === undefined) return ''
  const next = body.search(/^#{1,2} /m)
  return next < 0 ? body : body.slice(0, next)
}
function check(h, trace, expected) {
  const got = trace[0]?.value
  if (typeof got?.markdown !== 'string' || typeof got?.stdout !== 'string')
    return violation(
      'report',
      `report failed: ${got?.error ?? 'missing text'}`,
      'published evidence',
    )
  const actualLaws = Object.fromEntries(
    [...got.markdown.matchAll(/^\| (law_\d+) \| (\d+) \|$/gm)].map(
      ([, name, count]) => [name, Number(count)],
    ),
  )
  const lawBreach = differs(
    'report',
    'published evidence',
    actualLaws,
    expected.lawCounts,
  )
  if (lawBreach) return lawBreach
  const misses = []
  if (!baselineEnclosed(got.markdown)) misses.push('literal baseline enclosure')
  const gapBody = gapSection(got.markdown)
  if (
    expected.gaps.length > 0 &&
    /^\s*(?:None\.|No gaps[.!]?)\s*$/im.test(gapBody)
  )
    misses.push('nonempty gap section claims no gaps')
  for (const key of expected.unownedKeys)
    if (gapBody.includes(key))
      misses.push('unowned warning listed as a gap ' + key)
  for (const gap of expected.gaps) {
    const block = gapBlock(got.markdown, gap.key)
    if (!block.includes(gap.key)) misses.push('key ' + gap.key)
    for (const code of gap.intent
      ? [label(gap.i, 'intent')]
      : [`operation_${gap.i}()`, `replacement_${gap.i}()`])
      if (!block.includes(code)) misses.push('code ' + code)
    if (
      gap.detail &&
      !block
        .split('\n')
        .some((line) => line.includes('Detail:') && line.includes(gap.detail))
    )
      misses.push('detail ' + gap.key)
    for (const change of gap.changes)
      if (!block.includes(change)) misses.push('changed observation ' + change)
    for (const law of gap.laws)
      if (!block.includes(law)) misses.push('gap law ' + law)
    const group = gap.intent
      ? `authored mutants (src/file${gap.fn}.mjs)`
      : `fn read${gap.fn} (src/file${gap.fn}.mjs)`
    if (
      !got.markdown
        .split('\n')
        .some((line) => /^#{1,6} /.test(line) && line.includes(group))
    )
      misses.push('group ' + group)
    if (
      ['inside', 'both'].includes(gap.owner) &&
      !got.stdout.includes('owner.oracle.property.test.mjs')
    )
      misses.push('inside owner')
    if (
      ['outside', 'both'].includes(gap.owner) &&
      !got.stdout.includes('/outside/other.oracle.property.test.mjs')
    )
      misses.push('outside owner')
    if (
      ['inside', 'both'].includes(gap.owner) &&
      got.stdout.includes('/pkg/owner.oracle.property.test.mjs')
    )
      misses.push('owner not relative to package')
    const original = h.rows[gap.i]
    if (
      ['framework-error', 'crashed'].includes(original.status) &&
      gap.detail &&
      !got.messages[gap.i]?.includes(gap.detail)
    )
      misses.push('directive error cause ' + gap.key)
    if (
      original.named &&
      [
        'framework-error',
        'crashed',
        'random-only-kill',
        'agreement-only-kill',
      ].includes(original.status) &&
      !got.messages[gap.i]?.includes(`failure_${gap.i}`)
    )
      misses.push('directive test ' + gap.key)
  }
  if (h.excluded)
    for (const file of ['excluded-one.test.mjs', 'excluded-two.test.mjs'])
      if (!got.markdown.includes(file) || !got.stdout.includes(file))
        misses.push('excluded ' + file)
  if (!got.stdout.includes('oracle-gaps: note results output/results.json'))
    misses.push('results path')
  const summary = new RegExp(
    `${expected.total} mutants, ${expected.killed} killed, ${expected.gaps.length} gaps, ${expected.unowned} unowned`,
  )
  if (!summary.test(got.stdout)) misses.push('stdout totals')
  if (
    !got.markdown.includes(`${expected.killed} killed by a law`) ||
    !got.markdown.includes(`${expected.crashed} crashed production`)
  )
    misses.push('report totals')
  return misses.length
    ? violation('report', misses.join('; '), 'published evidence')
    : pass
}
oracleProperty({
  id: 'oracle-gaps.published-evidence',
  owns: [
    'oracle-gaps/report.mjs#renderReport',
    'oracle-gaps/report.mjs#renderStdout',
    'oracle-gaps/report.mjs#messageOf',
    'oracle-gaps/report.mjs#distinguishingDirective',
  ],
  law: {
    statement:
      'For every supported classified record set, report renderings retain the promised per-gap evidence, owner paths, excluded files, output location and first-law counts, while probe records are excluded from judged totals.',
    authority:
      'Existing oracle-gaps.report-classify report completeness, order and stream laws; README error Detail-line contract.',
    limits:
      'The bounded record grammar above; unrelated formatting and long/control-character escaping are judged separately.',
  },
  histories: {
    arbitrary: histories,
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states: constructed.flatMap((c) => c.enters),
    constructed,
  },
  timeout: 1000,
  model,
  driver,
  check,
  reached: (h) => [
    ...(h.baselineFailed && h.configTicks >= 3
      ? ['baseline replay backticks']
      : []),
    ...h.rows.map((r) => 'status ' + r.status),
    ...h.rows
      .filter(
        (r) =>
          r.status === 'survived' &&
          !r.named &&
          !r.detail &&
          r.owner === 'none' &&
          !r.laws.length &&
          r.changes === 0,
      )
      .map((r) => 'partial ' + r.survivor),
    ...(h.excluded ? ['excluded ordinary files'] : []),
    ...(h.rows.some((r) => r.probe) ? ['probe record'] : []),
    ...(h.rows.filter(
      (r) => r.status === 'killed' && !r.probe && r.laws.includes(0),
    ).length > 1
      ? ['repeated law']
      : []),
    ...(h.rows.some(
      (r) =>
        !r.named &&
        !r.detail &&
        !r.laws.length &&
        r.changes === 0 &&
        r.owner === 'none',
    )
      ? ['optional metadata absent']
      : []),
    ...(h.rows.length === 0 ? ['no records'] : []),
  ],
  calibrations: [
    ...(process.platform === 'win32'
      ? []
      : [
          {
            name: 'baseline fence closes before its replay text',
            history: { constructed: 'baseline replay with 5 backticks' },
            law: 'published evidence',
            corrupt: (trace) =>
              trace.map((row) => ({
                ...row,
                value: {
                  ...row.value,
                  markdown: row.value.markdown.replace(
                    /^(`{3,})text\n/m,
                    '$1text\n````````````\n',
                  ),
                },
              })),
          },
        ]),
    {
      name: 'nonempty gap section says none',
      history: { constructed: 'status survived' },
      law: 'published evidence',
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: {
            ...row.value,
            markdown: row.value.markdown.replace(
              '## Gaps\n',
              '## Gaps\nNone.\n',
            ),
          },
        })),
    },
    {
      name: 'unowned warning placed in gap section',
      history: { constructed: 'status unowned' },
      law: 'published evidence',
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: {
            ...row.value,
            markdown: row.value.markdown.replace('## Unowned (warnings)\n', ''),
          },
        })),
    },
    {
      name: 'baseline fence omitted',
      history: { constructed: 'no records' },
      law: 'published evidence',
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: {
            ...row.value,
            markdown: row.value.markdown.replace(
              /^(`{3,}|~{3,})(?:text)?\n/gm,
              '',
            ),
          },
        })),
    },
    {
      name: 'error detail omitted',
      history: { constructed: 'status crashed' },
      law: 'published evidence',
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: {
            ...row.value,
            markdown: row.value.markdown.replace(/^.*Detail:.*\n/gm, ''),
          },
        })),
    },
    {
      name: 'law frequency changed',
      history: { constructed: 'multiple mutants under one law' },
      law: 'published evidence',
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: {
            ...row.value,
            markdown: row.value.markdown.replace(
              '| law_0 | 2 |',
              '| law_0 | 1 |',
            ),
          },
        })),
    },
  ],
})
