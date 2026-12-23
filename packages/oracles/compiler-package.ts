import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/** Source and destination paths inside the compiler's private package. */
export function compilerPackageFiles(
  libraries: ReadonlyArray<string>,
): Array<readonly [string, string]> {
  return [
    [`lib/typescript.js`, `lib/typescript.cjs`],
    ...libraries
      .filter((file) => /^lib(?:\.[a-z0-9]+)*\.d\.ts$/.test(file))
      .map((file) => [`lib/${file}`, `lib/${file}`] as const),
    [`LICENSE.txt`, `LICENSE.txt`],
    [`ThirdPartyNoticeText.txt`, `ThirdPartyNoticeText.txt`],
  ]
}

/** Replace the private compiler without shipping its manifest or executables. */
export function packageTypescript(source: string, destination: string): void {
  const files = compilerPackageFiles(readdirSync(join(source, `lib`)))
  rmSync(destination, { recursive: true, force: true })
  mkdirSync(join(destination, `lib`), { recursive: true })
  for (const [from, to] of files)
    copyFileSync(join(source, from), join(destination, to))
}
