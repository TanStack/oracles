import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { render } from 'pele'
import { mapHistories } from './histories.ts'
import { hasSection, show } from './compiler/ir.ts'
import type { CheckResult } from './compiler/ir.ts'
import type { compile } from './compiler/pipeline.ts'

const asset = (name: string) =>
  readFileSync(join(import.meta.dirname, name), 'utf8')
const json = (data: unknown) => JSON.stringify(data).replaceAll('<', '\\u003c')

export function publish(
  draft: string,
  result: CheckResult,
  compiled: ReturnType<typeof compile>,
  config: string,
  historiesFile: string,
) {
  const write = (name: string, text: string) =>
    writeFileSync(join(draft, name), text, { flag: 'wx' })
  const { chart, found, nodes, ids, report } = compiled
  const representatives = hasSection(result.spec, 'VIEW', 'SYMMETRY')
  if (historiesFile && (representatives || result.paths || result.drawing))
    throw new Error(
      'Overlay requires a full state graph without VIEW or SYMMETRY. Use a smaller, unreduced configuration.',
    )
  const graph = {
    edges: Object.fromEntries(compiled.edges),
    histories: historiesFile
      ? mapHistories(
          JSON.parse(readFileSync(historiesFile, 'utf8')),
          result.graph,
        )
      : undefined,
    model: result.spec.module,
    config,
    title: chart?.title,
    scope: result.paths ? 'paths' : result.drawing ? 'partial' : 'graph',
    representatives,
    checked: result.states,
    rules: [...result.rules, ...result.properties].map(({ rule, outcome }) => ({
      ...rule,
      outcome,
    })),
    nodes: Array.from(nodes, ([id, node]) => ({
      id,
      path: node.path,
      states: node.members.map((i) => ids[i]),
    })),
    states: Array.from(result.graph.states, ([id, state]) => ({
      id,
      ...state,
      vars: Object.fromEntries(
        Object.entries(state.vars).map(([k, v]) => [k, show(v)]),
      ),
    })),
    steps: result.graph.steps,
    witnesses: found.map(({ rule, start, path, loop, stutters }) => ({
      rule,
      loop,
      stutters,
      frames: [
        { state: start, action: 'Init' },
        ...path.map(({ state, action }) => ({ state, action })),
      ],
    })),
  }
  write('graph.json', json(graph))
  let svg = ''
  let error = ''
  const mmd = chart ? readFileSync(join(draft, 'chart.mmd'), 'utf8') : ''
  const theme = asset('blueprint.css')
  if (chart) {
    try {
      svg = render(mmd, {
        // Match the monospace theme, including edge labels. Pele's default
        // proportional metrics otherwise let long adjacent labels overlap.
        measurer: {
          width: (text, size) => Array.from(text).length * size * 0.64,
        },
        links: false,
        images: false,
        limit: 1_000_000,
        outputLimit: 8_000_000,
        maxEdges: 10_000,
      }).svg
    } catch (e) {
      error = 'Pele could not draw the chart. ' + String(e)
      console.warn(error)
    }
    if (svg)
      write(
        'chart.svg',
        svg.replace(
          /<svg[^>]*>/,
          (tag) => tag + '<style>' + theme + '</style>',
        ),
      )
  }
  // The same document opens from disk or inside the devtools sandbox. All
  // model-derived strings enter as JSON and are displayed as text.
  const page = asset('viewer.html')
    .replace('/* theme */', () => theme)
    .replace('/* viewer */', () => asset('viewer.mjs'))
    .replace('<!-- data -->', () => json({ graph, report, svg, mmd, error }))
  write('index.html', page)
}
