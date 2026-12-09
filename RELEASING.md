# Releasing TanStack Oracles

The two public npm packages are:

| Package                           | Contents                                                                            |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| `@tanstack/oracles`               | Oracle testing framework, `/route` entry point, `oracle-gaps` CLI, skills, and docs |
| `@tanstack/eslint-plugin-oracles` | ESLint rules and configurations for oracle tests                                    |

The root workspace and `@tanstack/bug-search` are private.

## First release

For the first release, the patch changesets advance both public packages
from `0.0.0` to `0.0.1` under npm's default `latest` tag.

Before the first release:

1. Enable **Allow GitHub Actions to create and approve pull requests** in
   the repository's Actions settings. The Changesets action uses
   `GITHUB_TOKEN` to maintain its version pull request.
2. For the first publication, add an Actions secret named `NPM_TOKEN` with
   permission to create and publish public packages in the `@tanstack` scope.
   Use a granular npm token with bypass 2FA enabled for automation. npm
   trusted publishers can be configured after the packages exist.

After this setup reaches `main`, the Version Packages workflow opens or updates
**ci: Version Packages** from `changeset-release/main`, then runs the same
checks and previews as a pull request. Main pushes only maintain that PR;
they cannot publish packages.

Merging that version PR into `main` triggers the Release workflow. It accepts
only a merged PR from this repository's `changeset-release/main` branch,
runs validation, and publishes the exact merge commit. Closing the PR without
merging it, merging another PR, or pushing directly to `main` does not
publish packages. Publication runs directly, so remaining changesets cannot
start another version PR. The workflow pushes the package tags and creates
GitHub releases from each version's changelog entry. Reruns retain existing
GitHub releases.

Before merging the first version PR, confirm that both public package
manifests are set to `0.0.1`.

If GitHub does not start CI on the bot-created version pull request, a
maintainer can close and reopen it to trigger `pull_request` checks.
`GITHUB_TOKEN` does not trigger workflows on its own pushes.

Immediately before the first OIDC release, configure each package's trusted
publisher on npm with organization **TanStack**, repository **oracles**, and
workflow filename **release.yml**. Allow direct publishing, then remove
`NPM_TOKEN` from Actions. Complete the first successful OIDC publication within
two days. If the configuration expires, delete it and create a new one before
retrying within two days. The workflow grants
`id-token: write`; the Node version in `.nvmrc` includes a compatible npm
CLI (trusted publishing needs npm 11.5.1 or newer).

Consumers can then install the packages with their peer dependencies:

```sh
pnpm add -D @tanstack/oracles fast-check vitest
pnpm add -D @tanstack/eslint-plugin-oracles eslint
```

## Subsequent releases

1. Run `pnpm changeset` with each user-facing change and select the affected
   packages and bump types. Commit the generated Markdown file with the change.
   Before 1.0, every change is a `patch`, new features included. Do not use
   `minor` or `major`.
2. Merge the change to `main`. Changesets updates the version pull request
   with versions, changelogs, and the lockfile before main validation starts.
3. Review and merge the `changeset-release/main` version pull request. That
   merge starts release validation, then publishes the merged package versions
   to npm and creates GitHub releases.

Packages version independently. An unchanged package does not get a new
release. `pnpm changeset status` shows the pending release plan.

For a manual publish from a built version commit, run
`pnpm run changeset:publish`.

## Recovering a tag push after npm publication

If npm publication succeeds but GitHub rejects the package tags because the
token lacks `workflows` permission, the packages are already published.
This can happen when the release uses an older merge commit whose workflows
differ from the current workflow. A maintainer with Contents and Workflows
write access can push the package tags at that exact merge commit, then rerun
the failed release job to finish the GitHub releases. Do not publish a new
package version for this metadata failure. The built-in `GITHUB_TOKEN` cannot
be granted Workflows write access through workflow YAML; unattended recovery
requires a GitHub App token or fine-grained PAT with that permission.
