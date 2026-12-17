/**
 * Literate Oracle for `src/atlas-render.ts`.
 *
 * ```ts
 * renderAtlasHtml(atlasInput) // → standalone light/dark SVG HTML monograph matching all input fields
 * ```
 *
 * Authority:
 *  - Maintainer requirement (2026-12-16): Atlas pages are semi-auto-generated
 *    strictly from their input JSON with zero leaked hardcoded dataset strings,
 *    exact dynamic fANOVA/Dolan-More summaries, safe HTML escaping, and support
 *    for optional alloc curves and numbered source snippets.
 *
 * Limits:
 *  - Verifies structural HTML/SVG content and embedded JSON rather than live
 *    browser CSS pixel layout.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import { renderAtlasHtml } from '../src/atlas-render'
import type { Observation } from '../src/oracle-property'
import type { AtlasInput } from '../src/atlas-render'

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  const obs = trace.find((entry) => entry.checkpoint === `result`)
  return obs?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

interface AtlasGenSpec {
  readonly subject: string
  readonly twin: string
  readonly topFactor: `alpha` | `beta` | `alpha*beta`
  readonly topShare: number
  readonly hasCrashCap: boolean
  readonly includeAlloc: boolean
  readonly includeCalloutStory: boolean
  readonly includeSnippets: boolean
  readonly includeHtmlSpecials: boolean
  readonly useMsRegime: boolean
  readonly opCount: number
  readonly poisonUndefinedText: boolean
}

const atlasSpecArb: fc.Arbitrary<AtlasGenSpec> = fc.record({
  subject: fc.constantFrom(`libA`, `fastStore`, `tinyQueue`),
  twin: fc.constantFrom(`refB`, `baselineLib`),
  topFactor: fc.constantFrom(`alpha`, `beta`, `alpha*beta`),
  topShare: fc.constantFrom(0.55, 0.72),
  hasCrashCap: fc.boolean(),
  includeAlloc: fc.boolean(),
  includeCalloutStory: fc.boolean(),
  includeSnippets: fc.boolean(),
  includeHtmlSpecials: fc.boolean(),
  useMsRegime: fc.boolean(),
  opCount: fc.constantFrom(1, 2),
  poisonUndefinedText: fc.boolean(),
})

function buildAtlasInput(s: AtlasGenSpec): AtlasInput {
  const title = s.includeHtmlSpecials
    ? `Atlas <script>&"quote"`
    : `Atlas for ${s.subject}`
  const wallLast = s.hasCrashCap ? 0.75 : 1.0
  const allocLast = s.hasCrashCap ? 0.5 : 1.0
  const mainEffects = {
    alpha: s.topFactor === `alpha` ? s.topShare : 0.1,
    beta: s.topFactor === `beta` ? s.topShare : 0.05,
  }
  const pairwiseInteractions: Record<string, number> = s.includeHtmlSpecials
    ? { 'beta*alpha': s.topFactor === `alpha*beta` ? s.topShare : 0.08 }
    : { 'alpha*beta': s.topFactor === `alpha*beta` ? s.topShare : 0.08 }
  const flags = [
    { indexed: false, batched: false },
    { indexed: true, batched: false },
  ]
  const ops =
    s.opCount === 1
      ? [s.includeHtmlSpecials ? `op</script><img onerror=1>` : `op1`]
      : [`op1`, `op2`]
  const hypercubeMatrix = ops.map((op) => ({
    op,
    cols: flags.map((fl) => ({
      flags: fl,
      subjectStatus: `ok` as const,
      twinStatus: `ok` as const,
      subjectWallMs: 1.2,
      twinWallMs: 1.0,
      wallRatio: 1.2,
      subjectAllocKB: 10,
      twinAllocKB: 8,
      allocRatio: 1.25,
    })),
  }))

  return {
    meta: {
      eyebrow: `Eval ${s.subject}`,
      title,
      lede: `Lede for ${s.subject}`,
      subjectShort: s.subject,
      twinShort: s.twin,
      kpis: [
        {
          label: `KPI1`,
          value: `2.0x`,
          tone: `good`,
          sub:
            s.poisonUndefinedText && !s.includeCalloutStory
              ? `slope undefined vs NaN`
              : `sub`,
        },
      ],
    },
    actions: {
      protect: [{ head: `Win`, body: `fast` }],
      consider: [{ head: `Cliff`, body: `slow` }],
      tradeoff: [{ head: `Limit`, body: `depth` }],
    },
    method: {
      introHtml: `<strong>Intro</strong>`,
      metamorphicNote: `Self-consistent laws`,
      twoLensNote: `Radar + X-ray`,
      calibrationLine: `A/A PASS`,
    },
    metamorphicLaws: [
      {
        name: `Law 1`,
        expectation: `O(1)`,
        observed: `O(N)`,
        site: `src/a.ts:1`,
        status: `viol`,
        statusLabel: `VIOLATED`,
      },
    ],
    stories: s.includeCalloutStory
      ? [
          {
            title: `Callout Story`,
            chip: `note`,
            tone: `accent`,
            callout: true,
            bodyHtml: s.poisonUndefinedText ? undefined : `Mirage refuted`,
          },
        ]
      : [
          {
            title: `Story 1`,
            chip: `2x`,
            tone: `warn`,
            userActionHtml: s.poisonUndefinedText ? undefined : `run op`,
            symptomHtml: `slow`,
            rootCauseHtml: `loop`,
            optionsHtml: `fix`,
            snippets: s.includeSnippets
              ? [
                  {
                    file: `src/core.ts`,
                    startLine: 10,
                    highlightLines: [11],
                    caption: `hot line`,
                    code: `const a = 1\nconst b = a < 2`,
                  },
                ]
              : [],
          },
        ],
    atlas: {
      hypercubeFlags: flags,
      hypercubeMatrix,
      fanovaWall: { mainEffects, pairwiseInteractions },
      dolanMore: {
        subjectKey: s.subject,
        twinKey: s.twin,
        wall: {
          taus: [1, 2, 5, 10],
          curves: {
            [s.subject]: [0.5, 0.75, wallLast, wallLast],
            [s.twin]: [0.75, 0.9, 1.0, 1.0],
          },
        },
        alloc: s.includeAlloc
          ? {
              taus: [1, 2, 5, 10],
              curves: {
                [s.subject]: [0.25, 0.5, allocLast, allocLast],
                [s.twin]: [0.8, 0.95, 1.0, 1.0],
              },
            }
          : null,
      },
      regimeGrid: [
        s.useMsRegime
          ? {
              n: 200,
              deltaFrac: 0.5,
              deltaCount: 100,
              subjectMs: 0.2,
              twinMs: 0.1,
            }
          : {
              n: 200,
              deltaFrac: 0.5,
              deltaCount: 100,
              subjectUs: 20,
              twinUs: 20,
            },
        // Sparse off-diagonal cell with 0.07 to test both sparse grid safety (R3-12) and float rounding (R3-13)
        {
          n: 100,
          deltaFrac: 0.07,
          deltaCount: 7,
          subjectUs: 10,
          twinUs: 10,
        },
      ],
      primNotes: [
        { title: `Box`, tone: `warn`, bodyHtml: `<code>op = op1</code>` },
      ],
    },
    ladders: [
      {
        name: `lWin`,
        desc: `d1`,
        env: `Node`,
        maxN: 100,
        bA: 1.0,
        bB: 1.5,
        valA: `1 ms`,
        valB: `2 ms`,
        verdict: `2x faster`,
        category: `win`,
      },
      {
        name: `lSlow`,
        desc: `d2`,
        env: `Chromium`,
        maxN: 100,
        bA: 1.5,
        bB: 1.0,
        valA: `2 ms`,
        valB: `1 ms`,
        verdict: `2x slower`,
        category: `slow`,
      },
      {
        name: `lTie`,
        desc: `d3`,
        env: `Chromium`,
        maxN: 100,
        bA: 1.0,
        bB: 1.0,
        valA: `1 ms`,
        valB: `1 ms`,
        verdict: `parity`,
        category: `tie`,
      },
    ],
    decisions: [
      {
        title: `Decision 1`,
        questionHtml: `Fix?`,
        tradeoffHtml: `10 lines`,
      },
    ],
    scopeLimits: [`Only Node tested`],
    repro: { summary: `seed 1`, commands: `node run.mjs` },
  }
}

const FULL_SPEC: AtlasGenSpec = {
  subject: `fastStore`,
  twin: `baselineLib`,
  topFactor: `alpha*beta`,
  topShare: 0.72,
  hasCrashCap: true,
  includeAlloc: true,
  includeCalloutStory: false,
  includeSnippets: true,
  includeHtmlSpecials: true,
  useMsRegime: true,
  opCount: 2,
  poisonUndefinedText: false,
}

oracleProperty({
  id: `atlas-render.data-driven-monograph`,
  owns: [`src/atlas-render.ts`],
  law: {
    statement: `For every generated AtlasInput, renderAtlasHtml rejects poisoned "undefined"/"NaN" display strings with RangeError and otherwise emits valid HTML containing the exact dynamic top fANOVA driver, exact hypercube cell count, exact Dolan-More crash cap (when < 100%), optional alloc SVG only when provided, safely escaped titles/code snippets, and zero leaked foreign dataset strings.`,
    authority: `Kyle Mathews, 2026-12-16T21:50Z ("they should be semi-auto generated by just passing in an array of data"), 21:28Z ("an algorithmic atlas style report to share with other tanstack maintainers") and 22:01Z ("Any maintainer would love to see the code snippets at play here"); fail-fast artifact integrity (reject unformatted "undefined"/"NaN") in the preservation list approved 2026-12-17T00:24Z ("ok looks right"); views per ATLAS.md`,
    limits: `Checks rendered HTML/SVG semantics rather than visual pixel layout.`,
  },
  histories: {
    arbitrary: atlasSpecArb,
    runs: 50,
    fixedSeeds: [20261216],
    states: [
      `full-with-cap-and-snippets`,
      `no-alloc-no-cap`,
      `callout-story-escaped`,
      `poisoned-undefined-rejected`,
    ],
    constructed: [
      {
        name: `full-with-cap-and-snippets`,
        enters: [`full-with-cap-and-snippets`],
        build: (): AtlasGenSpec => ({ ...FULL_SPEC }),
      },
      {
        name: `no-alloc-no-cap`,
        enters: [`no-alloc-no-cap`],
        build: (): AtlasGenSpec => ({
          ...FULL_SPEC,
          hasCrashCap: false,
          includeAlloc: false,
          topFactor: `alpha`,
          useMsRegime: false,
          opCount: 1,
        }),
      },
      {
        name: `callout-story-escaped`,
        enters: [`callout-story-escaped`],
        build: (): AtlasGenSpec => ({
          ...FULL_SPEC,
          includeCalloutStory: true,
          includeSnippets: false,
          includeHtmlSpecials: true,
        }),
      },
      {
        name: `poisoned-undefined-rejected`,
        enters: [`poisoned-undefined-rejected`],
        build: (): AtlasGenSpec => ({
          ...FULL_SPEC,
          poisonUndefinedText: true,
        }),
      },
    ],
  },
  reached: (s) => {
    const st: Array<string> = []
    if (s.poisonUndefinedText) {
      st.push(`poisoned-undefined-rejected`)
      return st
    }
    if (
      s.hasCrashCap &&
      s.includeAlloc &&
      s.includeSnippets &&
      !s.includeCalloutStory
    ) {
      st.push(`full-with-cap-and-snippets`)
    }
    if (!s.includeAlloc && !s.hasCrashCap) st.push(`no-alloc-no-cap`)
    if (s.includeCalloutStory && s.includeHtmlSpecials) {
      st.push(`callout-story-escaped`)
    }
    return st
  },
  model: (s) => {
    if (s.poisonUndefinedText) {
      return { rejectedRangeError: true }
    }
    const topLabel =
      s.includeHtmlSpecials && s.topFactor === `alpha*beta`
        ? `beta × alpha`
        : s.topFactor.replace(`*`, ` × `)
    const topPct = `${(s.topShare * 100).toFixed(1)}%`
    return {
      rejectedRangeError: false,
      crashed: false,
      hasDoctype: true,
      noForeignLeak: true,
      hasTopFanova: `Top driver: ${topLabel} (${topPct}).`,
      hasCellCount: `${s.opCount * 2} hypercube scenarios.`,
      hasWallSvg: true,
      hasAllocSvg: s.includeAlloc,
      hasCapDash: s.hasCrashCap,
      titleEscaped: true,
      hasSnippetBlock: !s.includeCalloutStory && s.includeSnippets,
      hasCalloutBlock: s.includeCalloutStory,
    }
  },
  driver: (s, observe) => {
    try {
      const input = buildAtlasInput(s)
      const html = renderAtlasHtml(input)
      const topLabel =
        s.includeHtmlSpecials && s.topFactor === `alpha*beta`
          ? `beta × alpha`
          : s.topFactor.replace(`*`, ` × `)
      const topPct = `${(s.topShare * 100).toFixed(1)}%`
      const expectedTop = `Top driver: ${topLabel} (${topPct}).`
      const expectedCells = `${s.opCount * 2} hypercube scenarios.`
      const titleEscaped = s.includeHtmlSpecials
        ? html.includes(`Atlas &lt;script&gt;&amp;&quot;quote&quot;`) &&
          !html.includes(`<title>Atlas <script>`)
        : html.includes(`<title>Atlas for ${s.subject}</title>`)
      const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html)
      const scriptSafe =
        scriptMatch !== null && !scriptMatch[1]!.includes(`</script>`)
      const clientEscapesAndNullSafe =
        html.includes(`function escHtml(`) &&
        html.includes(`!Number.isFinite(ratio)`)
      const noHardcoded64 =
        !html.includes(`64 cells`) && !html.includes(`64 scenarios`)
      const cleanDeltaPct =
        html.includes(`Δ = 7%`) && !html.includes(`7.000000000000001%`)
      const pairPct = `${(
        (s.topFactor === `alpha*beta` ? s.topShare : 0.08) * 100
      ).toFixed(1)}%`
      const reversedFanovaOk = html.includes(`>${pairPct}</td>`)
      const rejectsNanFanova = (() => {
        try {
          const bad = buildAtlasInput({ ...s, poisonUndefinedText: false })
          renderAtlasHtml({
            ...bad,
            atlas: {
              ...bad.atlas,
              fanovaWall: {
                mainEffects: { alpha: Number.NaN },
                pairwiseInteractions: {},
              },
            },
          })
          return false
        } catch (err) {
          return err instanceof RangeError
        }
      })()
      observe(`result`, {
        rejectedRangeError: false,
        crashed: false,
        hasDoctype: html.startsWith(`<!doctype html>`),
        noForeignLeak:
          !/\b(?:redact|react-dom|keyed|memo|effects|redactStatus|reactWallMs)\b/i.test(
            html,
          ) &&
          noHardcoded64 &&
          scriptSafe &&
          clientEscapesAndNullSafe &&
          cleanDeltaPct &&
          reversedFanovaOk &&
          rejectsNanFanova &&
          !html.includes(`op × keyed (40.1%)`) &&
          !html.includes(`N = 1,000, deepTree D = 1,200`),
        hasTopFanova: html.includes(expectedTop) ? expectedTop : `missing`,
        hasCellCount: html.includes(expectedCells) ? expectedCells : `missing`,
        hasWallSvg: html.includes(`id="dm-wall"`),
        hasAllocSvg: html.includes(`id="dm-alloc"`),
        hasCapDash: html.includes(`stroke-dasharray="4,3"`),
        titleEscaped,
        hasSnippetBlock:
          html.includes(`class="code-card"`) &&
          html.includes(`const b = a &lt; 2`) &&
          html.includes(`class="code-line hl"`),
        hasCalloutBlock: html.includes(`class="callout"`),
      })
    } catch (err) {
      if (err instanceof RangeError) {
        observe(`result`, { rejectedRangeError: true })
      } else {
        observe(`result`, { crashed: true })
      }
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `atlas-render`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `hardcoded-foreign-subtitle-rejected`,
      history: { constructed: `full-with-cap-and-snippets` },
      law: `atlas-render`,
      corrupt: () =>
        replaceResult({
          crashed: false,
          hasDoctype: true,
          noForeignLeak: false,
          hasTopFanova: `missing`,
          hasCellCount: `missing`,
          hasWallSvg: true,
          hasAllocSvg: true,
          hasCapDash: true,
          titleEscaped: true,
          hasSnippetBlock: true,
          hasCalloutBlock: false,
        }),
    },
  ],
})
