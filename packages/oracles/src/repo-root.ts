/** Files whose presence marks a repository or workspace root. */
const ROOT_MARKERS = [`.git`, `pnpm-workspace.yaml`, `lerna.json`]

/** Whether a package.json's text declares workspaces. */
function declaresWorkspaces(text: string | null): boolean {
  if (text === null) return false
  try {
    return (
      (JSON.parse(text) as { workspaces?: unknown }).workspaces !== undefined
    )
  } catch {
    return false
  }
}

/**
 * The nearest directory at or above `startDir` that holds a repository or
 * workspace marker, else `startDir`. `readText` returns a file's text, or
 * null when the file does not exist (a directory such as `.git` reads as
 * any non-null string).
 */
export function findRepoRoot(
  startDir: string,
  readText: (path: string) => string | null,
): string {
  for (let dir = startDir; ;) {
    if (
      ROOT_MARKERS.some((m) => readText(`${dir}/${m}`) !== null) ||
      declaresWorkspaces(readText(`${dir}/package.json`))
    ) {
      return dir
    }
    const parent = dir.slice(0, dir.lastIndexOf(`/`))
    if (parent === `` || parent === dir) return startDir
    dir = parent
  }
}
