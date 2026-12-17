export interface AtlasKpi {
  readonly label: string
  readonly value: string
  readonly tone: `good` | `warn` | `crit` | `accent`
  readonly sub: string
}

export interface AtlasActionItem {
  readonly head: string
  readonly body: string
}

export interface AtlasLawRow {
  readonly name: string
  readonly expectation: string
  readonly observed: string
  readonly site: string
  readonly status: `pass` | `viol` | `limit` | `tie`
  readonly statusLabel: string
}

export interface AtlasCodeSnippet {
  readonly file: string
  readonly startLine?: number
  readonly highlightLines?: ReadonlyArray<number>
  readonly caption?: string
  readonly code: string
}

export interface AtlasStory {
  readonly title: string
  readonly chip: string
  readonly tone: `good` | `warn` | `crit` | `accent`
  readonly callout?: boolean
  readonly bodyHtml?: string
  readonly userActionHtml?: string
  readonly symptomHtml?: string
  readonly rootCauseHtml?: string
  readonly optionsHtml?: string
  readonly snippets?: ReadonlyArray<AtlasCodeSnippet>
  readonly extraHtml?: string
}

export interface AtlasHypercubeCell {
  readonly flags: Readonly<Record<string, boolean>>
  readonly subjectStatus?: `ok` | `crash` | `missing`
  readonly twinStatus?: `ok` | `crash` | `missing`
  readonly subjectWallMs?: number | null
  readonly twinWallMs?: number | null
  readonly wallRatio: number | null
  readonly subjectAllocKB?: number | null
  readonly twinAllocKB?: number | null
  readonly allocRatio: number | null
}

export interface AtlasHypercubeRow {
  readonly op: string
  readonly cols: ReadonlyArray<AtlasHypercubeCell>
}

export interface AtlasDolanProfile {
  readonly taus: ReadonlyArray<number>
  readonly curves: Readonly<Record<string, ReadonlyArray<number>>>
}

export interface AtlasInput {
  readonly meta: {
    readonly eyebrow: string
    readonly title: string
    readonly lede: string
    readonly subjectShort: string
    readonly twinShort: string
    readonly kpis: ReadonlyArray<AtlasKpi>
  }
  readonly actions: {
    readonly protect: ReadonlyArray<AtlasActionItem>
    readonly consider: ReadonlyArray<AtlasActionItem>
    readonly tradeoff: ReadonlyArray<AtlasActionItem>
  }
  readonly method: {
    readonly introHtml: string
    readonly metamorphicNote: string
    readonly twoLensNote: string
    readonly calibrationLine: string
  }
  readonly metamorphicLaws: ReadonlyArray<AtlasLawRow>
  readonly stories: ReadonlyArray<AtlasStory>
  readonly atlas: {
    readonly hypercubeFlags: ReadonlyArray<Readonly<Record<string, boolean>>>
    readonly hypercubeMatrix: ReadonlyArray<AtlasHypercubeRow>
    readonly fanovaWall: {
      readonly mainEffects: Readonly<Record<string, number>>
      readonly pairwiseInteractions: Readonly<Record<string, number>>
    }
    readonly dolanMore: {
      readonly subjectKey?: string
      readonly twinKey?: string
      readonly wall: AtlasDolanProfile
      readonly alloc: AtlasDolanProfile | null
      readonly wallSubtitle?: string
      readonly allocSubtitle?: string
    }
    readonly regimeGrid: ReadonlyArray<{
      readonly n: number
      readonly deltaFrac: number
      readonly deltaCount: number
      readonly subjectUs?: number
      readonly twinUs?: number
      readonly subjectMs?: number
      readonly twinMs?: number
    }>
    readonly primNotes: ReadonlyArray<{
      readonly title: string
      readonly tone: `good` | `warn` | `crit` | `accent`
      readonly bodyHtml: string
    }>
  }
  readonly ladders: ReadonlyArray<{
    readonly name: string
    readonly desc: string
    readonly env: string
    readonly maxN: number
    readonly bA: number
    readonly bB: number
    readonly valA: string
    readonly valB: string
    readonly verdict: string
    readonly category: `win` | `slow` | `tie`
  }>
  readonly decisions: ReadonlyArray<{
    readonly title: string
    readonly questionHtml: string
    readonly tradeoffHtml: string
  }>
  readonly scopeLimits: ReadonlyArray<string>
  readonly repro: {
    readonly summary: string
    readonly commands: string
  }
}

function esc(s: unknown): string {
  return String(s ?? ``)
    .replace(/&/g, `&amp;`)
    .replace(/</g, `&lt;`)
    .replace(/>/g, `&gt;`)
    .replace(/"/g, `&quot;`)
}

function renderSnippets(
  snippets: ReadonlyArray<AtlasCodeSnippet> | undefined,
): string {
  if (!snippets || snippets.length === 0) return ``
  return snippets
    .map((sn) => {
      const start = sn.startLine ?? 1
      const hi = new Set(sn.highlightLines ?? [])
      const lines = sn.code.split(`\n`)
      const rows = lines
        .map((line, i) => {
          const ln = start + i
          const cls = hi.has(ln) ? `code-line hl` : `code-line`
          return `<div class="${cls}"><span class="ln">${ln}</span><span class="src">${esc(line)}</span></div>`
        })
        .join(``)
      return `<div class="code-card">
        <div class="code-head"><code>${esc(sn.file)}:${start}–${start + lines.length - 1}</code>${sn.caption ? `<span class="code-cap">${esc(sn.caption)}</span>` : ``}</div>
        <div class="code-body">${rows}</div>
      </div>`
    })
    .join(``)
}

function dolanSvg(
  profile: AtlasDolanProfile,
  opts: {
    id: string
    title: string
    subtitle: string
    seriesA: { key: string; label: string }
    seriesB: { key: string; label: string }
    capPct: number | null
    readoutId: string
  },
): string {
  const { id, title, subtitle, seriesA, seriesB, capPct, readoutId } = opts
  const W = 440
  const H = 205
  const L = 46
  const R = 18
  const T = 20
  const B = 34
  const pw = W - L - R
  const ph = H - T - B
  const taus = profile.taus
  const logMin = Math.log10(taus[0]!)
  const logMax = Math.log10(taus[taus.length - 1]!)
  const xOf = (t: number) =>
    L + ((Math.log10(t) - logMin) / (logMax - logMin)) * pw
  const yOf = (p: number) => T + (1 - p) * ph
  const stepPath = (ys: ReadonlyArray<number>) => {
    let d = `M ${xOf(taus[0]!).toFixed(1)} ${yOf(ys[0]!).toFixed(1)}`
    for (let i = 1; i < taus.length; i++) {
      d += ` H ${xOf(taus[i]!).toFixed(1)} V ${yOf(ys[i]!).toFixed(1)}`
    }
    return d
  }
  const yTicks = [0, 0.25, 0.5, 0.75, 1.0]
  if (capPct !== null && capPct < 100 && !yTicks.includes(capPct / 100)) {
    yTicks.push(capPct / 100)
  }
  const xTicks = [1, 1.5, 2, 3, 5, 10]
  const ysA = profile.curves[seriesA.key]!
  const ysB = profile.curves[seriesB.key]!
  const hitRects = taus
    .map((t, i) => {
      const x0 = i === 0 ? L : (xOf(taus[i - 1]!) + xOf(t)) / 2
      const x1 =
        i === taus.length - 1 ? W - R : (xOf(t) + xOf(taus[i + 1]!)) / 2
      const msg = `At τ = ${t}× best: ${seriesA.label} solves ${((ysA[i] ?? 0) * 100).toFixed(1)}% of cells · ${seriesB.label} solves ${((ysB[i] ?? 0) * 100).toFixed(1)}%`
      return `<rect x="${x0.toFixed(1)}" y="${T}" width="${Math.max(4, x1 - x0).toFixed(1)}" height="${ph}" fill="transparent" style="cursor:crosshair" data-readout="${readoutId}" data-msg="${esc(msg)}"/>`
    })
    .join(``)

  return `
  <div class="panel">
    <div class="panel-title">${esc(title)}</div>
    <div class="panel-sub">${esc(subtitle)}</div>
    <svg id="${esc(id)}" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(title)}">
      ${yTicks
        .map((p) => {
          const isCap = capPct !== null && Math.round(p * 100) === capPct
          return `<line x1="${L}" y1="${yOf(p).toFixed(1)}" x2="${W - R}" y2="${yOf(p).toFixed(1)}" stroke="${isCap ? `var(--viz-crit)` : `var(--viz-grid)`}" stroke-width="1" ${isCap ? `stroke-dasharray="4,3"` : ``}/>
          <text x="${L - 7}" y="${(yOf(p) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" font-family="var(--font-mono)" fill="${isCap ? `var(--viz-crit)` : `var(--fg-faint)`}">${Math.round(p * 100)}%</text>`
        })
        .join(``)}
      ${xTicks
        .map(
          (t) =>
            `<text x="${xOf(t).toFixed(1)}" y="${H - 13}" text-anchor="middle" font-size="10" font-family="var(--font-mono)" fill="var(--fg-faint)">${t}×</text>`,
        )
        .join(``)}
      <text x="${(L + W - R) / 2}" y="${H - 1}" text-anchor="middle" font-size="10" fill="var(--fg-faint)">Within factor τ of the faster runtime (log scale)</text>
      <path d="${stepPath(ysB)}" fill="none" stroke="var(--viz-s1)" stroke-width="2.4"/>
      <path d="${stepPath(ysA)}" fill="none" stroke="var(--viz-s2)" stroke-width="2.4"/>
      <text x="${xOf(10) - 4}" y="${(yOf(ysB.at(-1) ?? 0) - 6).toFixed(1)}" text-anchor="end" font-size="10.5" font-weight="600" font-family="var(--font-mono)" fill="var(--viz-s1)">${esc(seriesB.label)} (${Math.round((ysB.at(-1) ?? 0) * 100)}%)</text>
      <text x="${xOf(10) - 4}" y="${(yOf(ysA.at(-1) ?? 0) + 15).toFixed(1)}" text-anchor="end" font-size="10.5" font-weight="600" font-family="var(--font-mono)" fill="var(--viz-s2)">${esc(seriesA.label)} (${Math.round((ysA.at(-1) ?? 0) * 100)}%)</text>
      ${hitRects}
    </svg>
    <div class="atlas-readout" id="${esc(readoutId)}">Hover across τ values above to inspect exact pass rates.</div>
  </div>`
}

const POISONED_DISPLAY_RE =
  /^\s*(?:undefined|NaN)\s*$|\b(?:slope|ratio|alloc|wall|p95)\s+(?:undefined|NaN)\b|\b(?:undefined|NaN)\s*(?:ms|us|µs|KB|MB|%|×|x)\b|:(?:undefined|NaN)\b/

function assertCleanAtlasDisplay(data: AtlasInput): void {
  for (const kpi of data.meta.kpis) {
    for (const field of [kpi.label, kpi.value, kpi.sub]) {
      if (POISONED_DISPLAY_RE.test(field)) {
        throw new RangeError(`Atlas KPI contains unformatted value: "${field}"`)
      }
    }
  }
  for (const row of data.ladders) {
    if (!Number.isFinite(row.bA) || !Number.isFinite(row.bB)) {
      throw new RangeError(`Atlas ladder "${row.name}" has non-finite slope`)
    }
    for (const field of [row.valA, row.valB, row.verdict]) {
      if (POISONED_DISPLAY_RE.test(field)) {
        throw new RangeError(
          `Atlas ladder "${row.name}" contains unformatted value: "${field}"`,
        )
      }
    }
  }
  for (const story of data.stories) {
    const required = story.callout
      ? [story.bodyHtml]
      : [
          story.userActionHtml,
          story.symptomHtml,
          story.rootCauseHtml,
          story.optionsHtml,
        ]
    for (const field of required) {
      if (typeof field !== `string` || field.trim().length === 0) {
        throw new RangeError(
          `Atlas story "${story.title}" is missing a required body field`,
        )
      }
      if (POISONED_DISPLAY_RE.test(field)) {
        throw new RangeError(
          `Atlas story "${story.title}" contains unformatted value: "${field.slice(0, 60)}"`,
        )
      }
    }
  }
  for (const [k, v] of Object.entries(data.atlas.fanovaWall.mainEffects)) {
    if (!Number.isFinite(v)) {
      throw new RangeError(`Atlas fANOVA main effect "${k}" is non-finite`)
    }
  }
  for (const [k, v] of Object.entries(
    data.atlas.fanovaWall.pairwiseInteractions,
  )) {
    if (!Number.isFinite(v)) {
      throw new RangeError(
        `Atlas fANOVA pairwise interaction "${k}" is non-finite`,
      )
    }
  }
  const checkDolan = (label: string, prof: AtlasDolanProfile) => {
    for (const tau of prof.taus) {
      if (!Number.isFinite(tau)) {
        throw new RangeError(`Atlas Dolan-More "${label}" has non-finite tau`)
      }
    }
    for (const [variant, ys] of Object.entries(prof.curves)) {
      for (const y of ys) {
        if (!Number.isFinite(y)) {
          throw new RangeError(
            `Atlas Dolan-More "${label}" curve "${variant}" has non-finite value`,
          )
        }
      }
    }
  }
  checkDolan(`wall`, data.atlas.dolanMore.wall)
  if (data.atlas.dolanMore.alloc) {
    checkDolan(`alloc`, data.atlas.dolanMore.alloc)
  }
  for (const r of data.atlas.regimeGrid) {
    const nums = [
      r.n,
      r.deltaFrac,
      r.deltaCount,
      r.subjectUs,
      r.twinUs,
      r.subjectMs,
      r.twinMs,
    ]
    for (const v of nums) {
      if (v !== undefined && !Number.isFinite(v)) {
        throw new RangeError(`Atlas regimeGrid cell contains non-finite value`)
      }
    }
  }
}

function formatPct(frac: number): string {
  return `${Number((frac * 100).toFixed(4))}%`
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, `\\u003c`)
    .replace(/>/g, `\\u003e`)
    .replace(/&/g, `\\u0026`)
    .replaceAll(String.fromCharCode(0x2028), `\\u2028`)
    .replaceAll(String.fromCharCode(0x2029), `\\u2029`)
}

export function renderAtlasHtml(data: AtlasInput): string {
  assertCleanAtlasDisplay(data)
  const fanovaFactors = Object.keys(data.atlas.fanovaWall.mainEffects)
  const fanovaEntries: Array<[string, number]> = [
    ...Object.entries(data.atlas.fanovaWall.mainEffects).map(
      ([k, v]): [string, number] => [k, v],
    ),
    ...Object.entries(data.atlas.fanovaWall.pairwiseInteractions).map(
      ([k, v]): [string, number] => [k.replace(`*`, ` × `), v],
    ),
  ].sort((a, b) => b[1] - a[1])
  const topFanovaText = fanovaEntries[0]
    ? `Top driver: ${fanovaEntries[0][0]} (${(fanovaEntries[0][1] * 100).toFixed(1)}%).`
    : ``
  const totalHcCells = data.atlas.hypercubeMatrix.reduce(
    (s, r) => s + r.cols.length,
    0,
  )
  const dmWallKeys = Object.keys(data.atlas.dolanMore.wall.curves)
  const subjectKey =
    data.atlas.dolanMore.subjectKey ?? dmWallKeys[0] ?? `subject`
  const twinKey = data.atlas.dolanMore.twinKey ?? dmWallKeys[1] ?? `twin`
  const flagNames = Object.keys(data.atlas.hypercubeFlags[0] ?? {})
  const flagListHtml = flagNames.map((f) => `<code>${esc(f)}</code>`).join(`, `)
  const wallCapPct = Math.round(
    (data.atlas.dolanMore.wall.curves[subjectKey]?.at(-1) ?? 1) * 100,
  )
  const allocCapPct = data.atlas.dolanMore.alloc
    ? Math.round(
        (data.atlas.dolanMore.alloc.curves[subjectKey]?.at(-1) ?? 1) * 100,
      )
    : null
  const fanovaRowsHtml = fanovaFactors
    .map((f1, i) => {
      const tds = fanovaFactors
        .map((f2, j) => {
          if (j < i) return `<td class="empty-cell"></td>`
          const v =
            (i === j
              ? data.atlas.fanovaWall.mainEffects[f1]
              : (data.atlas.fanovaWall.pairwiseInteractions[`${f1}*${f2}`] ??
                data.atlas.fanovaWall.pairwiseInteractions[`${f2}*${f1}`])) ?? 0
          const pct = (v * 100).toFixed(1)
          const intensity = Math.min(1, v / 0.42)
          const bg =
            i === j
              ? `color-mix(in srgb, var(--viz-s1) ${Math.round(14 + 62 * intensity)}%, var(--surface))`
              : `color-mix(in srgb, var(--viz-s2) ${Math.round(10 + 68 * intensity)}%, var(--surface))`
          const msg =
            i === j
              ? `Main effect of "${f1}": explains ${pct}% of wall-ratio variance across the 2^k hypercube.`
              : `Pairwise interaction "${f1} × ${f2}": explains ${pct}% of wall-ratio variance (cannot be seen by changing one flag at a time).`
          return `<td class="hm-cell" style="background:${bg}" data-readout="fanova-readout" data-msg="${esc(msg)}">${pct}%</td>`
        })
        .join(``)
      return `<tr><th class="row-lbl">${esc(f1)}</th>${tds}</tr>`
    })
    .join(`\n`)

  const regSizes = [...new Set(data.atlas.regimeGrid.map((r) => r.n))].sort(
    (a, b) => a - b,
  )
  const regFracs = [
    ...new Set(data.atlas.regimeGrid.map((r) => r.deltaFrac)),
  ].sort((a, b) => a - b)
  const regMap = new Map(
    data.atlas.regimeGrid.map((r) => [`${r.n}|${r.deltaFrac}`, r]),
  )
  const regimeRowsHtml = regSizes
    .map((n) => {
      const tds = regFracs
        .map((f) => {
          const r = regMap.get(`${n}|${f}`)
          if (!r) {
            return `<td class="hm-cell empty-cell" data-readout="regime-readout" data-msg="N = ${n.toLocaleString()}, Δ = ${formatPct(f)}: not measured">—</td>`
          }
          const aUs = Number(
            (r.subjectUs ?? (r.subjectMs ?? 0) * 1000).toFixed(1),
          )
          const bUs = Number((r.twinUs ?? (r.twinMs ?? 0) * 1000).toFixed(1))
          const ratio = Number((aUs / Math.max(bUs, 0.1)).toFixed(2))
          const cls =
            ratio <= 1.15
              ? `cell-win`
              : ratio <= 1.65
                ? `cell-mid`
                : `cell-slow`
          const msg = `N = ${n.toLocaleString()}, Δ = ${r.deltaCount} items (${formatPct(f)}): ${data.meta.subjectShort} ${aUs} µs vs ${data.meta.twinShort} ${bUs} µs (${ratio.toFixed(2)}×)`
          return `<td class="hm-cell ${cls}" data-readout="regime-readout" data-msg="${esc(msg)}"><b>${ratio.toFixed(2)}×</b><div class="tiny">${aUs} / ${bUs} µs</div></td>`
        })
        .join(``)
      return `<tr><th class="row-lbl">N = ${n.toLocaleString()}</th>${tds}</tr>`
    })
    .join(`\n`)

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>${esc(data.meta.title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Space+Grotesk:wght@600;700&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #f8fafc;
      --surface: #ffffff;
      --surface-subtle: #f1f5f9;
      --border: #e2e8f0;
      --border-strong: #cbd5e1;
      --fg: #0f172a;
      --fg-muted: #475569;
      --fg-faint: #64748b;
      --accent: #1d4ed8;
      --accent-soft: #eff6ff;
      --accent-border: #bfdbfe;
      --good: #047857;
      --good-soft: #ecfdf5;
      --good-border: #a7f3d0;
      --warn: #c2410c;
      --warn-soft: #fff7ed;
      --warn-border: #fed7aa;
      --crit: #b91c1c;
      --crit-soft: #fef2f2;
      --crit-border: #fecaca;
      --code-bg: #f1f5f9;
      /* Validated CVD-safe dataviz palette (Delta E >= 9.2) */
      --viz-s1: #2a78d6;
      --viz-s2: #eb6834;
      --viz-s3: #0d9488;
      --viz-crit: #b91c1c;
      --viz-grid: rgba(15, 23, 42, 0.12);
      --font-display: "Space Grotesk", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --font-body: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
      color-scheme: light;
    }
    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) {
        --bg: #0b1120;
        --surface: #111827;
        --surface-subtle: #1e293b;
        --border: #1f2937;
        --border-strong: #334155;
        --fg: #f1f5f9;
        --fg-muted: #cbd5e1;
        --fg-faint: #94a3b8;
        --accent: #60a5fa;
        --accent-soft: #172554;
        --accent-border: #1e40af;
        --good: #34d399;
        --good-soft: #064e3b;
        --good-border: #065f46;
        --warn: #fb923c;
        --warn-soft: #431407;
        --warn-border: #9a3412;
        --crit: #f87171;
        --crit-soft: #450a0a;
        --crit-border: #991b1b;
        --code-bg: #1e293b;
        --viz-s1: #3987e5;
        --viz-s2: #f97316;
        --viz-s3: #14b8a6;
        --viz-crit: #ef4444;
        --viz-grid: rgba(241, 245, 249, 0.13);
        color-scheme: dark;
      }
    }
    :root[data-theme="dark"] {
      --bg: #0b1120;
      --surface: #111827;
      --surface-subtle: #1e293b;
      --border: #1f2937;
      --border-strong: #334155;
      --fg: #f1f5f9;
      --fg-muted: #cbd5e1;
      --fg-faint: #94a3b8;
      --accent: #60a5fa;
      --accent-soft: #172554;
      --accent-border: #1e40af;
      --good: #34d399;
      --good-soft: #064e3b;
      --good-border: #065f46;
      --warn: #fb923c;
      --warn-soft: #431407;
      --warn-border: #9a3412;
      --crit: #f87171;
      --crit-soft: #450a0a;
      --crit-border: #991b1b;
      --code-bg: #1e293b;
      --viz-s1: #3987e5;
      --viz-s2: #f97316;
      --viz-s3: #14b8a6;
      --viz-crit: #ef4444;
      --viz-grid: rgba(241, 245, 249, 0.13);
      color-scheme: dark;
    }

    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--fg);
      font-family: var(--font-body);
      font-size: 15.5px;
      line-height: 1.65;
      -webkit-font-smoothing: antialiased;
      padding: 0 max(16px, env(safe-area-inset-left, 0px)) 72px max(16px, env(safe-area-inset-right, 0px));
    }
    .wrap { max-width: 1020px; margin: 0 auto; }
    code { font-family: var(--font-mono); font-size: 0.87em; background: var(--code-bg); padding: 1px 5px; border-radius: 4px; }
    pre { font-family: var(--font-mono); font-size: 12.5px; background: var(--code-bg); border: 1px solid var(--border); border-radius: 8px; padding: 12px 14px; overflow-x: auto; }
    .code-card { margin-top: 12px; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--code-bg); }
    .code-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; padding: 6px 12px; background: var(--surface-subtle); border-bottom: 1px solid var(--border); font-size: 11.5px; }
    .code-head code { background: transparent; padding: 0; font-weight: 600; color: var(--fg); }
    .code-cap { color: var(--fg-faint); font-size: 11.5px; }
    .code-body { padding: 8px 0; overflow-x: auto; font-family: var(--font-mono); font-size: 12px; line-height: 1.55; }
    .code-line { display: flex; padding: 0 12px; white-space: pre; }
    .code-line.hl { background: var(--warn-soft); border-left: 3px solid var(--warn); padding-left: 9px; }
    .code-line .ln { width: 42px; flex: 0 0 42px; text-align: right; padding-right: 12px; color: var(--fg-faint); user-select: none; }
    .code-line .src { color: var(--fg); }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }

    /* Top bar */
    .topbar {
      display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
      padding: 16px 0; border-bottom: 1px solid var(--border); margin-bottom: 32px;
    }
    .topnav { display: flex; gap: 16px; flex-wrap: wrap; font-size: 13.5px; font-weight: 500; }
    .topnav a { color: var(--fg-muted); }
    .topnav a:hover { color: var(--accent); text-decoration: none; }
    .theme-btn {
      font-family: var(--font-mono); font-size: 12px; background: var(--surface); color: var(--fg-muted);
      border: 1px solid var(--border-strong); border-radius: 99px; padding: 4px 11px; cursor: pointer;
    }
    .theme-btn:hover { border-color: var(--accent); color: var(--fg); }

    /* Hero */
    .eyebrow {
      font-family: var(--font-mono); font-size: 12px; font-weight: 500; color: var(--accent);
      letter-spacing: 0.02em; margin-bottom: 8px;
    }
    h1 {
      font-family: var(--font-display); font-size: clamp(28px, 4vw, 38px); line-height: 1.15;
      letter-spacing: -0.025em; margin: 0 0 12px;
    }
    .lede { font-size: 17.5px; color: var(--fg-muted); max-width: 68ch; margin: 0 0 24px; line-height: 1.55; }
    .prose { max-width: 68ch; color: var(--fg-muted); }
    .prose strong { color: var(--fg); }

    h2 {
      font-family: var(--font-display); font-size: 22px; letter-spacing: -0.02em;
      margin: 44px 0 10px; padding-top: 12px; border-top: 1px solid var(--border);
    }
    h3 { font-family: var(--font-display); font-size: 17px; margin: 0; letter-spacing: -0.01em; }

    /* Action strip (What should I do with this?) */
    .action-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; margin: 0 0 22px; }
    .action-card {
      background: var(--surface); border: 1px solid var(--border); border-top: 3px solid var(--border-strong);
      border-radius: 10px; padding: 15px 17px;
    }
    .action-card.protect { border-top-color: var(--good); }
    .action-card.consider { border-top-color: var(--warn); }
    .action-card.tradeoff { border-top-color: var(--accent); }
    .action-head { font-family: var(--font-mono); font-size: 11.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 8px; }
    .action-card.protect .action-head { color: var(--good); }
    .action-card.consider .action-head { color: var(--warn); }
    .action-card.tradeoff .action-head { color: var(--accent); }
    .action-card ul { margin: 0; padding-left: 17px; font-size: 13.5px; color: var(--fg-muted); }
    .action-card li { margin-bottom: 6px; }
    .action-card li strong { color: var(--fg); }

    /* KPI row */
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(215px, 1fr)); gap: 12px; margin: 18px 0 8px; }
    .kpi { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 15px 17px; }
    .kpi-lbl { font-family: var(--font-mono); font-size: 11px; color: var(--fg-faint); text-transform: uppercase; letter-spacing: 0.04em; }
    .kpi-val { font-family: var(--font-display); font-size: 1.85rem; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.2; margin: 4px 0; }
    .kpi-val.good { color: var(--good); }
    .kpi-val.warn { color: var(--warn); }
    .kpi-val.crit { color: var(--crit); }
    .kpi-val.accent { color: var(--accent); }
    .kpi-sub { font-size: 12.5px; color: var(--fg-muted); }

    /* Panels, guides, readouts */
    .panel { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 20px 22px; margin-bottom: 16px; }
    .panel-title { font-family: var(--font-display); font-size: 15.5px; font-weight: 700; margin-bottom: 2px; }
    .panel-sub { font-size: 13px; color: var(--fg-muted); margin-bottom: 12px; }
    .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    @media (max-width: 820px) { .two-col { grid-template-columns: 1fr; } }

    .atlas-guide {
      background: var(--accent-soft); border: 1px solid var(--accent-border); border-radius: 8px;
      padding: 11px 14px; margin-bottom: 12px; font-size: 13.5px; color: var(--fg-muted);
    }
    .atlas-guide strong { color: var(--fg); display: block; margin-bottom: 2px; }
    .atlas-readout {
      margin-top: 10px; padding: 8px 12px; border-radius: 6px; background: var(--surface-subtle);
      border: 1px solid var(--border); font-family: var(--font-mono); font-size: 12px; color: var(--fg);
      min-height: 36px; display: flex; align-items: center;
    }

    /* Segmented controls & pills */
    .controls { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 12px; }
    .pill-btn {
      font-family: var(--font-mono); font-size: 12px; padding: 5px 12px; border-radius: 99px;
      border: 1px solid var(--border-strong); background: var(--surface); color: var(--fg-muted); cursor: pointer;
    }
    .pill-btn[aria-pressed="true"] {
      background: var(--accent); border-color: var(--accent); color: #ffffff; font-weight: 600;
    }

    /* Story cards */
    .story { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 20px 22px; margin-bottom: 14px; }
    .story-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
    .stat-chip {
      font-family: var(--font-mono); font-size: 12px; font-weight: 600; padding: 3px 10px; border-radius: 99px; white-space: nowrap;
    }
    .stat-chip.good { background: var(--good-soft); color: var(--good); border: 1px solid var(--good-border); }
    .stat-chip.warn { background: var(--warn-soft); color: var(--warn); border: 1px solid var(--warn-border); }
    .stat-chip.crit { background: var(--crit-soft); color: var(--crit); border: 1px solid var(--crit-border); }
    .stat-chip.accent { background: var(--accent-soft); color: var(--accent); border: 1px solid var(--accent-border); }
    .beats { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 18px; margin-top: 8px; font-size: 14px; }
    @media (max-width: 720px) { .beats { grid-template-columns: 1fr; } }
    .beat-lbl { font-family: var(--font-mono); font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--fg-faint); margin-bottom: 2px; }
    .beat-body { color: var(--fg-muted); }
    .beat-body strong { color: var(--fg); }

    /* Callouts */
    .callout {
      background: var(--warn-soft); border: 1px solid var(--warn-border); border-left: 4px solid var(--warn);
      border-radius: 8px; padding: 14px 17px; margin: 16px 0; font-size: 14px; color: var(--fg-muted);
    }
    .callout strong { color: var(--fg); }
    .callout-blue {
      background: var(--accent-soft); border: 1px solid var(--accent-border); border-left: 4px solid var(--accent);
      border-radius: 10px; padding: 15px 18px; margin-bottom: 12px; font-size: 14px; color: var(--fg-muted);
    }
    .callout-blue h4 { font-family: var(--font-display); font-size: 15.5px; color: var(--fg); margin: 0 0 6px; }

    /* Tables & Heatmaps */
    .tbl-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid var(--border); padding: 7px 9px; text-align: left; vertical-align: top; }
    th { background: var(--surface-subtle); font-weight: 600; font-size: 11.5px; color: var(--fg-muted); }
    .num { text-align: right; font-family: var(--font-mono); white-space: nowrap; }
    .row-lbl { text-align: right; font-family: var(--font-mono); font-size: 11.5px; white-space: nowrap; background: var(--surface-subtle); }
    .flag-lbl { color: var(--fg-faint); font-weight: 500; }
    .dot-cell { text-align: center; background: var(--surface-subtle); padding: 5px; }
    .upset-dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; }
    .upset-dot.on { background: var(--fg); }
    .upset-dot.off { background: var(--border-strong); opacity: 0.5; }
    .hm-cell { text-align: center; font-family: var(--font-mono); font-size: 11.5px; font-weight: 600; cursor: crosshair; }
    .empty-cell { background: var(--bg); border-color: transparent; }
    .cell-win { background: color-mix(in srgb, var(--viz-s3) 26%, var(--surface)); }
    .cell-mid { background: color-mix(in srgb, var(--viz-s2) 22%, var(--surface)); }
    .cell-slow { background: color-mix(in srgb, var(--viz-s2) 45%, var(--surface)); }
    .tiny { font-size: 10px; font-weight: 400; opacity: 0.8; }
    .legend { display: flex; flex-wrap: wrap; gap: 12px; font-size: 11.5px; color: var(--fg-muted); margin-top: 9px; }
    .sw { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; vertical-align: middle; }
    .badge { display: inline-block; font-family: var(--font-mono); font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 99px; white-space: nowrap; }
    td .badge { white-space: normal; word-break: break-word; }
    .badge.pass { background: var(--good-soft); color: var(--good); border: 1px solid var(--good-border); }
    .badge.viol { background: var(--warn-soft); color: var(--warn); border: 1px solid var(--warn-border); }
    .badge.limit { background: var(--crit-soft); color: var(--crit); border: 1px solid var(--crit-border); }
    .badge.tie { background: var(--surface-subtle); color: var(--fg-muted); border: 1px solid var(--border-strong); }

    footer {
      margin-top: 48px; padding-top: 20px; border-top: 1px solid var(--border);
      font-size: 13px; color: var(--fg-faint);
    }
  </style>
</head>
<body>
<div class="wrap">
  <header class="topbar">
    <nav class="topnav" aria-label="Sections">
      <a href="#verdict">Verdict</a>
      <a href="#method">How it works</a>
      <a href="#laws">Internal laws</a>
      <a href="#stories">Stories</a>
      <a href="#atlas">Interactive Atlas</a>
      <a href="#ladders">Scenarios</a>
      <a href="#decisions">Decisions</a>
    </nav>
    <button class="theme-btn" id="theme-toggle" type="button">Theme: Auto</button>
  </header>

  <section id="verdict">
    <div class="eyebrow">${esc(data.meta.eyebrow)}</div>
    <h1>${esc(data.meta.title)}</h1>
    <p class="lede">${esc(data.meta.lede)}</p>

    <div class="action-grid">
      <div class="action-card protect">
        <div class="action-head">Keep &amp; Protect (Already Winning)</div>
        <ul>${data.actions.protect.map((x) => `<li><strong>${esc(x.head)}</strong> — ${esc(x.body)}</li>`).join(``)}</ul>
      </div>
      <div class="action-card consider">
        <div class="action-head">Worth Considering (Real Costs / Bugs)</div>
        <ul>${data.actions.consider.map((x) => `<li><strong>${esc(x.head)}</strong> — ${esc(x.body)}</li>`).join(``)}</ul>
      </div>
      <div class="action-card tradeoff">
        <div class="action-head">Known Tradeoffs &amp; False Alarms</div>
        <ul>${data.actions.tradeoff.map((x) => `<li><strong>${esc(x.head)}</strong> — ${esc(x.body)}</li>`).join(``)}</ul>
      </div>
    </div>

    <div class="kpi-grid">
      ${data.meta.kpis
        .map(
          (k) => `<div class="kpi">
        <div class="kpi-lbl">${esc(k.label)}</div>
        <div class="kpi-val ${esc(k.tone)}">${esc(k.value)}</div>
        <div class="kpi-sub">${esc(k.sub)}</div>
      </div>`,
        )
        .join(``)}
    </div>
  </section>

  <section id="method">
    <h2>How Performance Oracles Work</h2>
    <p class="prose">${data.method.introHtml}</p>
    <div class="two-col" style="margin-top:14px">
      <div class="panel" style="margin-bottom:0">
        <div class="panel-title">1. Self-Consistency Laws First (No Reference Library Needed)</div>
        <p style="font-size:13.5px;color:var(--fg-muted);margin:6px 0 0">${esc(data.method.metamorphicNote)}</p>
      </div>
      <div class="panel" style="margin-bottom:0">
        <div class="panel-title">2. Statistical Radar + Deterministic X-Ray (+ Optional Twin)</div>
        <p style="font-size:13.5px;color:var(--fg-muted);margin:6px 0 0">${esc(data.method.twoLensNote)}</p>
      </div>
    </div>
    <div class="atlas-readout" style="margin-top:12px">
      Calibration checks: ${esc(data.method.calibrationLine)}
    </div>
  </section>

  <section id="laws">
    <h2>Internal Metamorphic Laws (${esc(data.meta.subjectShort)} Alone)</h2>
    <p class="prose">Before comparing against any other library, we test whether <code>${esc(data.meta.subjectShort)}</code> obeys basic algorithmic self-consistency laws on its own.</p>
    <div class="panel">
      <div class="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>Law</th>
              <th>What should hold</th>
              <th>What we measured on ${esc(data.meta.subjectShort)}</th>
              <th>Site</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${data.metamorphicLaws
              .map(
                (l) => `<tr>
              <td><strong>${esc(l.name)}</strong></td>
              <td>${esc(l.expectation)}</td>
              <td>${esc(l.observed)}</td>
              <td><code>${esc(l.site)}</code></td>
              <td><span class="badge ${esc(l.status)}">${esc(l.statusLabel)}</span></td>
            </tr>`,
              )
              .join(``)}
          </tbody>
        </table>
      </div>
    </div>
  </section>

  <section id="stories">
    <h2>The Concrete Stories</h2>
    <p class="prose">Each story starts from an action a real app performs, shows the measured effect and exact source line, and separates genuine architectural wins from open maintainer tradeoffs.</p>
    ${data.stories
      .map((s) =>
        s.callout
          ? `<div class="callout">
        <div class="story-head" style="margin-bottom:6px"><h3>${esc(s.title)}</h3><span class="stat-chip ${esc(s.tone)}">${esc(s.chip)}</span></div>
        <p style="margin:0">${s.bodyHtml}</p>
      </div>`
          : `<article class="story">
        <div class="story-head"><h3>${esc(s.title)}</h3><span class="stat-chip ${esc(s.tone)}">${esc(s.chip)}</span></div>
        <div class="beats">
          <div><div class="beat-lbl">What a user does</div><div class="beat-body">${s.userActionHtml}</div></div>
          <div><div class="beat-lbl">What happens</div><div class="beat-body">${s.symptomHtml}</div></div>
          <div><div class="beat-lbl">Why (exact code site)</div><div class="beat-body">${s.rootCauseHtml}</div></div>
          <div><div class="beat-lbl">What you can do</div><div class="beat-body">${s.optionsHtml}</div></div>
        </div>
        ${renderSnippets(s.snippets)}
        ${s.extraHtml ?? ``}
      </article>`,
      )
      .join(`\n`)}
  </section>

  <section id="atlas">
    <h2>Interactive Algorithmic Atlas (Zoom-Out Proof)</h2>
    <p class="prose">Every story above came from systematically sweeping the full matrix of operations, mode flags, and list sizes — not hand-picked examples. Hover any cell or curve to read its exact numbers.</p>

    <div class="panel">
      <div class="atlas-guide">
        <strong>How to read the Mode Map (Gray-Code 2^k Hypercube)</strong>
        Each column is one combination of feature flags (${flagListHtml}), ordered so neighbors flip <em>exactly one flag</em>. Think of it as an X-ray grid: whenever a color snaps sharply across a vertical boundary, the single flag that flipped at that boundary is the cause.
      </div>
      <div class="controls">
        <button class="pill-btn" data-hc-mode="wall" aria-pressed="true" type="button">Wall-Time (${esc(data.meta.subjectShort)} / ${esc(data.meta.twinShort)})</button>
        <button class="pill-btn" data-hc-mode="alloc" aria-pressed="false" type="button">GC-Inclusive Allocs (${esc(data.meta.subjectShort)} / ${esc(data.meta.twinShort)})</button>
      </div>
      <div class="tbl-wrap" id="hc-mount"></div>
      <div class="legend">
        <span><span class="sw" style="background:#0f766e"></span>≤0.25× (${esc(data.meta.subjectShort)} ≥4× better)</span>
        <span><span class="sw" style="background:#0d9488"></span>0.26–0.70× (better)</span>
        <span><span class="sw" style="background:#94a3b8"></span>0.71–1.25× (parity)</span>
        <span><span class="sw" style="background:#fb923c"></span>1.26–2.20× (slower)</span>
        <span><span class="sw" style="background:#ea580c"></span>&gt;2.20× (cliff)</span>
        <span><span class="sw" style="background:#b91c1c"></span>STACK overflow</span>
      </div>
      <div class="atlas-readout" id="hc-readout">Hover any cell above to inspect raw ${esc(data.meta.subjectShort)} vs ${esc(data.meta.twinShort)} timing and GC-inclusive allocations.</div>
    </div>

    <div class="two-col">
      <div class="panel">
        <div class="atlas-guide">
          <strong>How to read "What Actually Explains the Difference?" (fANOVA)</strong>
          Like splitting a monthly cloud bill by service and by <em>pair</em> of services: diagonal cells show how much one knob matters alone; off-diagonal cells show when two knobs collide.
        </div>
        <div class="tbl-wrap">
          <table>
            <thead><tr><th>Factor</th>${fanovaFactors.map((f) => `<th style="text-align:center">${esc(f)}</th>`).join(``)}</tr></thead>
            <tbody>${fanovaRowsHtml}</tbody>
          </table>
        </div>
        <div class="atlas-readout" id="fanova-readout">Hover a cell to read its variance share. ${esc(topFanovaText)}</div>
      </div>

      <div class="panel">
        <div class="atlas-guide">
          <strong>How to read "Plain-English Failure &amp; Win Rules" (PRIM)</strong>
          Instead of asking you to squint at ${totalHcCells} cells, PRIM automatically shrinks boxes around the worst crashes, slowest cliffs, and biggest wins and prints the exact rule.
        </div>
        ${data.atlas.primNotes
          .map(
            (p) =>
              `<div class="callout-blue" style="border-left-color:var(--${esc(p.tone)});background:var(--${esc(p.tone)}-soft);border-color:var(--${esc(p.tone)}-border);padding:11px 14px;margin-bottom:10px">
          <strong style="color:var(--fg)">${esc(p.title)}</strong><div style="font-size:13px;margin-top:3px">${p.bodyHtml}</div>
        </div>`,
          )
          .join(``)}
      </div>
    </div>

    <div class="atlas-guide">
      <strong>How to read Overall Reliability Curves (Dolan–Moré Profiles)</strong>
      Imagine picking one of the ${totalHcCells} scenarios at random and asking: <em>"How often is this library within 2× of the faster variant?"</em> Higher and further left is better. A curve that stops flat below 100% crashed on the remaining scenarios (shown by the red dashed ceiling).
    </div>
    <div class="two-col">
      ${dolanSvg(data.atlas.dolanMore.wall, {
        id: `dm-wall`,
        title: `Wall-Time Reliability`,
        subtitle:
          data.atlas.dolanMore.wallSubtitle ??
          `${totalHcCells} hypercube scenarios.`,
        seriesA: { key: subjectKey, label: data.meta.subjectShort },
        seriesB: { key: twinKey, label: data.meta.twinShort },
        capPct: wallCapPct < 100 ? wallCapPct : null,
        readoutId: `dm-wall-readout`,
      })}
      ${
        data.atlas.dolanMore.alloc
          ? dolanSvg(data.atlas.dolanMore.alloc, {
              id: `dm-alloc`,
              title: `Allocation Reliability (GC-Inclusive HeapProfiler)`,
              subtitle:
                data.atlas.dolanMore.allocSubtitle ??
                `Minor + major GC allocations across swept scenarios.`,
              seriesA: { key: subjectKey, label: data.meta.subjectShort },
              seriesB: { key: twinKey, label: data.meta.twinShort },
              capPct:
                allocCapPct !== null && allocCapPct < 100 ? allocCapPct : null,
              readoutId: `dm-alloc-readout`,
            })
          : ``
      }
    </div>

    <div class="panel">
      <div class="atlas-guide">
        <strong>How to read Small vs. Full-List Edits (2D Regime Map)</strong>
        Rows grow list size (<code>N</code>); columns grow what fraction of rows actually changed (<code>Δ</code> from 0.25% to 100%). This shows whether overhead only hurts tiny surgical edits or stays constant across full updates.
      </div>
      <div class="tbl-wrap">
        <table>
          <thead><tr><th>List Size</th>${regFracs.map((f) => `<th style="text-align:center">Δ = ${formatPct(f)}</th>`).join(``)}</tr></thead>
          <tbody>${regimeRowsHtml}</tbody>
        </table>
      </div>
      <div class="atlas-readout" id="regime-readout">Hover any regime cell to read calibrated microseconds.</div>
    </div>
  </section>

  <section id="ladders">
    <h2>All Scaling Scenarios (Filterable)</h2>
    <p class="prose">Every browser ladder uses auto-calibrated batched repeats (≥4 ms/sample) to avoid coarse timer quantization. Exponent <code>b ≈ 1.0</code> means linear scaling; <code>b ≈ 2.0</code> means quadratic.</p>
    <div class="controls">
      <button class="pill-btn" data-filter="all" aria-pressed="true" type="button">All (${data.ladders.length})</button>
      <button class="pill-btn" data-filter="win" aria-pressed="false" type="button">${esc(data.meta.subjectShort)} faster</button>
      <button class="pill-btn" data-filter="slow" aria-pressed="false" type="button">${esc(data.meta.subjectShort)} slower</button>
      <button class="pill-btn" data-filter="tie" aria-pressed="false" type="button">Parity</button>
    </div>
    <div class="panel">
      <div class="tbl-wrap">
        <table id="ladder-table">
          <thead>
            <tr>
              <th>Workload</th>
              <th>Env</th>
              <th class="num">Max N</th>
              <th class="num">Slope b (${esc(data.meta.subjectShort)})</th>
              <th class="num">Slope b (${esc(data.meta.twinShort)})</th>
              <th class="num">${esc(data.meta.subjectShort)}</th>
              <th class="num">${esc(data.meta.twinShort)}</th>
              <th>Verdict</th>
            </tr>
          </thead>
          <tbody>
            ${data.ladders
              .map(
                (r) => `<tr data-cat="${esc(r.category)}">
              <td><strong><code>${esc(r.name)}</code></strong><div class="tiny">${esc(r.desc)}</div></td>
              <td>${esc(r.env)}</td>
              <td class="num">${r.maxN.toLocaleString()}</td>
              <td class="num">${r.bA.toFixed(2)}</td>
              <td class="num">${r.bB.toFixed(2)}</td>
              <td class="num">${esc(r.valA)}</td>
              <td class="num">${esc(r.valB)}</td>
              <td><span class="badge ${r.category === `win` ? `pass` : r.category === `slow` ? `viol` : `tie`}">${esc(r.verdict)}</span></td>
            </tr>`,
              )
              .join(``)}
          </tbody>
        </table>
      </div>
    </div>
  </section>

  <section id="decisions">
    <h2>Open Design Decisions for Maintainers</h2>
    <p class="prose">Each item below is a concrete tradeoff that needs a maintainer call before changing production behavior.</p>
    ${data.decisions
      .map(
        (d) => `<div class="callout-blue">
      <h4>${esc(d.title)}</h4>
      <p style="margin:0 0 6px">${d.questionHtml}</p>
      <div style="font-size:13px"><strong>Tradeoff:</strong> ${d.tradeoffHtml}</div>
    </div>`,
      )
      .join(``)}

    <div class="panel" style="margin-top:20px">
      <div class="panel-title">What This Atlas Did Not Sweep Yet (Explicit Scope Limits)</div>
      <ul style="margin:8px 0 0;padding-left:18px;font-size:13.5px;color:var(--fg-muted)">
        ${data.scopeLimits.map((x) => `<li>${x}</li>`).join(``)}
      </ul>
    </div>
  </section>

  <footer>
    <strong>Methodology &amp; Reproducibility Record</strong> — ${esc(data.repro.summary)}
    <pre style="margin-top:10px">${esc(data.repro.commands)}</pre>
  </footer>
</div>

<script>
const ATLAS_DATA = ${safeInlineJson({
    subjectShort: data.meta.subjectShort,
    twinShort: data.meta.twinShort,
    hypercubeFlags: data.atlas.hypercubeFlags,
    hypercubeMatrix: data.atlas.hypercubeMatrix,
  })};

function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Theme toggle (Auto -> Dark -> Light)
const themeBtn = document.getElementById('theme-toggle');
const modes = ['auto', 'dark', 'light'];
let themeIdx = modes.indexOf(localStorage.getItem('atlas-theme') || 'auto');
if (themeIdx < 0) themeIdx = 0;
function applyTheme() {
  const m = modes[themeIdx];
  if (m === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', m);
  themeBtn.textContent = 'Theme: ' + m[0].toUpperCase() + m.slice(1);
  localStorage.setItem('atlas-theme', m);
}
applyTheme();
themeBtn.addEventListener('click', () => { themeIdx = (themeIdx + 1) % 3; applyTheme(); });

// Interactive Hypercube Wall / Alloc switch + readout
function cellStyle(ratio, crashed) {
  if (crashed) return { bg: '#b91c1c', fg: '#ffffff', txt: 'CRASH' };
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) {
    return { bg: 'var(--surface-subtle)', fg: 'var(--fg-muted)', txt: '—' };
  }
  if (ratio <= 0.25) return { bg: '#0f766e', fg: '#ffffff', txt: ratio.toFixed(2) + '×' };
  if (ratio <= 0.70) return { bg: '#0d9488', fg: '#ffffff', txt: ratio.toFixed(2) + '×' };
  if (ratio <= 1.25) return { bg: 'var(--surface-subtle)', fg: 'var(--fg)', txt: ratio.toFixed(2) + '×' };
  if (ratio <= 2.20) return { bg: '#fb923c', fg: '#111827', txt: ratio.toFixed(2) + '×' };
  return { bg: '#ea580c', fg: '#ffffff', txt: ratio.toFixed(2) + '×' };
}

function renderHypercube(mode) {
  const flags = Object.keys(ATLAS_DATA.hypercubeFlags[0] || {});
  let html = '<table><tbody>';
  for (const fn of flags) {
    html += '<tr><th class="row-lbl flag-lbl">' + escHtml(fn) + '</th>';
    for (const f of ATLAS_DATA.hypercubeFlags) {
      html += '<td class="dot-cell"><span class="upset-dot ' + (f[fn] ? 'on' : 'off') + '"></span></td>';
    }
    html += '</tr>';
  }
  for (const row of ATLAS_DATA.hypercubeMatrix) {
    html += '<tr><th class="row-lbl">' + escHtml(row.op) + '</th>';
    for (const col of row.cols) {
      const sStatus = col.subjectStatus || 'missing';
      const sWall = col.subjectWallMs;
      const tWall = col.twinWallMs;
      const sAlloc = col.subjectAllocKB;
      const tAlloc = col.twinAllocKB;
      const crashed = sStatus === 'crash';
      const ratio = mode === 'wall' ? col.wallRatio : col.allocRatio;
      const st = cellStyle(ratio, crashed);
      const fl = flags.map((k) => k + '=' + (col.flags[k] ? 'on' : 'off')).join(', ');
      const msg = crashed
        ? row.op + ' (' + fl + '): CRASH on ' + ATLAS_DATA.subjectShort + ' (' + ATLAS_DATA.twinShort + ' completed in ' + tWall + ' ms)'
        : row.op + ' (' + fl + '): Wall ' + sWall + ' ms vs ' + tWall + ' ms (' + col.wallRatio + '×) · Alloc ' + sAlloc + ' KB vs ' + tAlloc + ' KB (' + col.allocRatio + '×)';
      html += '<td class="hm-cell" style="background:' + st.bg + ';color:' + st.fg + '" data-readout="hc-readout" data-msg="' + escHtml(msg) + '">' + st.txt + '</td>';
    }
    html += '</tr>';
  }
  html += '</tbody></table>';
  document.getElementById('hc-mount').innerHTML = html;
  bindReadouts(document.getElementById('hc-mount'));
}

function bindReadouts(scope) {
  scope.querySelectorAll('[data-readout]').forEach((el) => {
    const show = () => {
      const target = document.getElementById(el.dataset.readout);
      if (target) target.textContent = el.dataset.msg;
    };
    el.addEventListener('mouseenter', show);
    el.addEventListener('focus', show);
    el.addEventListener('click', show);
  });
}

document.querySelectorAll('[data-hc-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-hc-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    renderHypercube(btn.dataset.hcMode);
  });
});

document.querySelectorAll('[data-filter]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    const cat = btn.dataset.filter;
    document.querySelectorAll('#ladder-table tbody tr').forEach((tr) => {
      tr.style.display = cat === 'all' || tr.dataset.cat === cat ? '' : 'none';
    });
  });
});

renderHypercube('wall');
bindReadouts(document);
</script>
</body>
</html>
`

  return html
}
