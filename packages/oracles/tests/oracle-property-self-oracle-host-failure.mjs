import { inspect } from 'node:util'
import { fileURLToPath } from 'node:url'

// Vite disposes source maps when a session closes. Materialize the original
// diagnostic while that session is still alive, before teardown can remove it.
export class ReportedHostFailure extends Error {
  constructor(error, context) {
    const diagnostic = describeHostFailure(error, context)
    super(diagnostic.message)
    this.name = diagnostic.name
  }
}

// Keep the diagnostic as text across the worker boundary: structured-cloning
// Error objects drops custom fields, and arbitrary thrown values need not clone.
/**
 * @param {*} error
 * @param {{operation: string, files: string[], config?: string | string[]}} context
 */
export function describeHostFailure(error, { operation, files, config }) {
  const original = inspect(error, {
    depth: null,
    maxArrayLength: null,
    maxStringLength: null,
    customInspect: false,
  })
  return {
    name: typeof error?.name === 'string' ? error.name : 'Error',
    message: [
      `Vitest host failed during ${operation}.`,
      `Config: ${config ?? 'unavailable'}`,
      `Tests: ${files.length ? files.join(', ') : 'unavailable'}`,
      `Original thrown value:\n${original}`,
      ...(typeof error?.stack === 'string' && error.stack.length
        ? []
        : ['Original stack and source location: unavailable.']),
    ].join('\n'),
  }
}

/** @param {{files?: string[], args?: string[], oneProcess?: boolean, close?: boolean, configurations?: string[]}} request */
export function hostFailureContext({
  files = [],
  args = [],
  oneProcess,
  close,
  configurations,
}) {
  // Only source paths are diagnostic context. Never echo environment values
  // or arbitrary CLI option values into the agent's failure output.
  let config = close
    ? undefined
    : fileURLToPath(
        new URL(
          oneProcess
            ? './oracle-property-self-oracle-one-process.config.ts'
            : '../vite.config.ts',
          import.meta.url,
        ),
      )
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--config' || arg === '-c') config = args[++index]
    else if (arg.startsWith('--config=') || arg.startsWith('-c='))
      config = arg.slice(arg.indexOf('=') + 1)
  }
  return {
    operation: close ? 'close persistent runner' : 'run receiving tests',
    files,
    config: close && configurations?.length ? configurations : config,
  }
}
