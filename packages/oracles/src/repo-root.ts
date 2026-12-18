import { dirname, join } from 'node:path'

/** Files whose presence marks a repository or workspace root. */
const ROOT_MARKERS = [`.git`, `pnpm-workspace.yaml`, `lerna.json`]

/** A package.json's `workspaces` field: undefined when absent or unparseable. */
function workspacesOf(text: string | null): unknown {
  try {
    // A JSON null throws here too, and is caught: it declares nothing.
    return (JSON.parse(text ?? ``) as { workspaces?: unknown }).workspaces
  } catch {
    // An unparseable package.json declares nothing.
    return undefined
  }
}

/**
 * The nearest directory at or above `startDir`, up to and including the
 * filesystem root, that holds a repository or workspace marker; else
 * `startDir`. `readText` returns a file's text, or null when the file does
 * not exist (a directory such as `.git` reads as any non-null string).
 */
export function findRepoRoot(
  startDir: string,
  readText: (path: string) => string | null,
): string {
  for (let dir = startDir; ; dir = dirname(dir)) {
    if (
      ROOT_MARKERS.some((m) => readText(join(dir, m)) !== null) ||
      workspacesOf(readText(join(dir, `package.json`))) !== undefined
    ) {
      return dir
    }
    if (dirname(dir) === dir) return startDir
  }
}
