import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const workflow = (name) =>
  parse(readFileSync(join(root, '.github/workflows', name), 'utf8'))
const release = workflow('release.yml')
const version = workflow('version.yml')

// GitHub schedules workflow concurrency before job conditions. Only the
// eligible publication job may join the shared queue, which retains up to
// GitHub's documented 100 pending jobs instead of replacing the previous one.
test('only guarded publication jobs enter the release queue', () => {
  assert.equal(release.concurrency, undefined)
  assert.deepEqual(release.jobs.release.concurrency, {
    group: 'release-main',
    'cancel-in-progress': false,
    queue: 'max',
  })
  assert.equal(release.jobs.release.needs, 'checks')
  const eligible = new Function(
    'github',
    'needs',
    'cancelled',
    `return (${release.jobs.release.if.replace(/^\$\{\{\s*|\s*\}\}$/g, '')})`,
  )
  const context = {
    repository: 'TanStack/oracles',
    event_name: 'pull_request',
    ref: 'refs/heads/main',
  }
  assert.equal(
    eligible(context, { checks: { result: 'success' } }, () => false),
    true,
  )
  assert.equal(
    eligible(context, { checks: { result: 'failure' } }, () => false),
    false,
  )
  context.event_name = 'workflow_dispatch'
  assert.equal(
    eligible(context, { checks: { result: 'skipped' } }, () => false),
    true,
  )
  context.ref = 'refs/heads/feature'
  assert.equal(
    eligible(context, { checks: { result: 'skipped' } }, () => false),
    false,
  )
  assert.deepEqual(release.on, {
    pull_request: { types: ['closed'], branches: ['main'] },
    workflow_dispatch: null,
  })
  const allowed = new Function('github', `return (${release.jobs.checks.if})`)
  const event = {
    repository: 'TanStack/oracles',
    event: {
      pull_request: {
        merged: true,
        head: {
          ref: 'changeset-release/main',
          repo: { full_name: 'TanStack/oracles' },
        },
      },
    },
  }
  assert.equal(allowed(event), true)
  for (const change of [
    (value) => {
      value.event.pull_request.merged = false
    },
    (value) => {
      value.event.pull_request.head.ref = 'feature'
    },
    (value) => {
      value.event.pull_request.head.repo.full_name = 'fork/oracles'
    },
    (value) => {
      value.repository = 'fork/oracles'
    },
  ]) {
    const other = structuredClone(event)
    change(other)
    assert.equal(allowed(other), false)
  }
})

test('version PR maintenance precedes validation without suppressing checks after failure', () => {
  assert.equal(version.jobs.version.needs, undefined)
  assert.equal(version.jobs.checks.needs, 'version')
  assert.equal(version.jobs.checks.if, '${{ !cancelled() }}')
})

test('main pushes only maintain the version PR and releases use the merge commit', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(manifest.scripts['changeset:publish'], 'changeset publish')
  assert.deepEqual(version.on, { push: { branches: ['main'] } })
  const action = version.jobs.version.steps.find((step) =>
    step.uses?.startsWith('changesets/action@'),
  )
  assert.equal(action.with.branch, 'main')
  assert.equal(action.with.publish, undefined)
  assert.equal(JSON.stringify(version).includes('NPM_TOKEN'), false)
  const checkout = release.jobs.release.steps.find((step) =>
    step.uses?.startsWith('actions/checkout@'),
  )
  assert.equal(checkout.with.ref, '${{ steps.release-pr.outputs.merge_sha }}')
})

test('manual release resolves only the verified merged version PR', (t) => {
  const resolver = release.jobs.release.steps.find(
    (step) => step.id === 'release-pr',
  )
  assert.ok(resolver, 'release metadata must be verified before checkout')
  const temporary = mkdtempSync(join(tmpdir(), 'release-pr-metadata-'))
  t.after(() => rmSync(temporary, { recursive: true, force: true }))
  const bin = join(temporary, 'bin')
  mkdirSync(bin)
  const gh = join(bin, 'gh')
  writeFileSync(gh, '#!/bin/sh\ncat "$RELEASE_METADATA_FIXTURE"\n')
  chmodSync(gh, 0o755)
  const merge = 'a1323afacd8c663ff10b624ac424b3d9443d654b'
  const valid = {
    merged: true,
    merge_commit_sha: merge,
    base: { ref: 'main' },
    head: {
      ref: 'changeset-release/main',
      repo: { full_name: 'TanStack/oracles' },
    },
  }
  const fixture = join(temporary, 'pr.json')
  const output = join(temporary, 'output')
  const execute = () =>
    execFileSync('bash', ['-euo', 'pipefail', '-c', resolver.run], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        RELEASE_METADATA_FIXTURE: fixture,
        RELEASE_PR: '345',
        GITHUB_REPOSITORY: 'TanStack/oracles',
        EXPECTED_MERGE_SHA: merge,
        GITHUB_OUTPUT: output,
      },
      stdio: 'pipe',
    })
  writeFileSync(fixture, JSON.stringify(valid))
  execute()
  assert.equal(readFileSync(output, 'utf8'), `merge_sha=${merge}\n`)
  for (const change of [
    (pr) => {
      pr.merged = false
    },
    (pr) => {
      pr.base.ref = 'feature'
    },
    (pr) => {
      pr.head.ref = 'feature'
    },
    (pr) => {
      pr.head.repo.full_name = 'fork/oracles'
    },
    (pr) => {
      pr.merge_commit_sha = 'b'.repeat(40)
    },
  ]) {
    const invalid = structuredClone(valid)
    change(invalid)
    writeFileSync(fixture, JSON.stringify(invalid))
    writeFileSync(output, '')
    assert.throws(execute)
    assert.equal(readFileSync(output, 'utf8'), '')
  }
})

const fakeCommands = `#!/usr/bin/env node
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
const file = process.env.RELEASE_FIXTURE_STATE
const state = JSON.parse(readFileSync(file, 'utf8'))
const args = process.argv.slice(2)
if (basename(process.argv[1]) === 'pnpm') {
  assert.deepEqual(args, ['run', 'changeset:publish'])
  if (process.env.NPM_TOKEN) {
    assert.equal(readFileSync(process.env.NPM_CONFIG_USERCONFIG, 'utf8'), '//registry.npmjs.org/:_authToken=fixture-token\\n')
  }
  state.publishCalls++
  for (const directory of readdirSync('packages')) {
    const pkg = JSON.parse(readFileSync(join('packages', directory, 'package.json'), 'utf8'))
    const tag = pkg.name + '@' + pkg.version
    if (pkg.private || state.registry.includes(tag)) continue
    state.registry.push(tag)
    state.published.push(tag)
    execFileSync('git', ['tag', '-a', tag, '-m', tag])
  }
} else {
  assert.equal(args[0], 'release')
  const tag = args[2]
  if (args[1] === 'view') process.exit(state.releases.some(release => release.tag === tag) ? 0 : 1)
  assert.equal(args[1], 'create')
  assert.ok(args.includes('--verify-tag'))
  assert.ok(!state.releases.some(release => release.tag === tag))
  if (state.failOnce && !state.failed) {
    state.failed = true
    writeFileSync(file, JSON.stringify(state))
    console.error('fixture GitHub release failure')
    process.exit(1)
  }
  state.releases.push({ tag, notes: readFileSync(args[args.indexOf('--notes-file') + 1], 'utf8').trim() })
}
writeFileSync(file, JSON.stringify(state))
`

// Execute the exact workflow shell against real local Git repositories and
// recording package/GitHub boundaries. No test contacts npm or GitHub.
for (const pending of [false, true]) {
  for (const token of ['', 'fixture-token']) {
    test(`publish reviewed versions, pending=${pending}, token=${!!token}, then retry`, (t) => {
      const publisher = release.jobs.release.steps.find(
        (step) => step.name === 'Publish packages',
      )
      assert.equal(
        typeof publisher.run,
        'string',
        'publication must not use the mixed version/publish action',
      )
      const temporary = mkdtempSync(join(tmpdir(), 'release-workflow-'))
      t.after(() => rmSync(temporary, { recursive: true, force: true }))
      let cwd = join(temporary, 'work')
      const remote = join(temporary, 'origin.git')
      const bin = join(temporary, 'bin')
      const runner = join(temporary, 'runner')
      for (const directory of [cwd, bin, runner]) mkdirSync(directory)
      const git = (...args) =>
        execFileSync('git', args, {
          cwd,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        }).trim()
      git('init', '-q')
      git('init', '--bare', '-q', remote)
      git('config', 'user.name', 'Release fixture')
      git('config', 'user.email', 'fixture@example.invalid')
      git('config', 'commit.gpgsign', 'false')
      git('config', 'tag.gpgsign', 'false')
      git('remote', 'add', 'origin', remote)
      writeFileSync(join(cwd, 'package.json'), '{"private":true}')
      for (const [directory, name, number, privatePackage] of [
        ['one', '@fixture/one', '0.0.1', false],
        ['two', '@fixture/two', '0.0.2', false],
        ['internal', '@fixture/internal', '0.0.0', true],
        ['unchanged', '@fixture/unchanged', '1.0.0', false],
      ]) {
        const destination = join(cwd, 'packages', directory)
        mkdirSync(destination, { recursive: true })
        writeFileSync(
          join(destination, 'package.json'),
          JSON.stringify({ name, version: number, private: privatePackage }),
        )
        writeFileSync(
          join(destination, 'CHANGELOG.md'),
          `# ${name}\n\n## ${number}\n\n${directory} current notes\n\n## 0.0.0-old\n\nOld notes\n`,
        )
      }
      git('add', '.')
      git('commit', '-qm', 'Previous release')
      git('tag', '@fixture/unchanged@1.0.0')
      if (pending) {
        mkdirSync(join(cwd, '.changeset'))
        writeFileSync(
          join(cwd, '.changeset/pending.md'),
          '---\n"@fixture/one": patch\n---\n\nFuture work.\n',
        )
      }
      writeFileSync(join(cwd, 'reviewed.txt'), 'Reviewed version PR merge\n')
      git('add', '.')
      git('commit', '-qm', 'Reviewed merge')
      git('tag', '@fixture/internal@0.0.0')
      git('push', 'origin', 'HEAD:refs/heads/main')
      git('config', '--unset', 'user.name')
      git('config', '--unset', 'user.email')
      const stateFile = join(temporary, 'state.json')
      writeFileSync(
        stateFile,
        JSON.stringify({
          registry: ['@fixture/unchanged@1.0.0'],
          publishCalls: 0,
          published: [],
          releases: [],
          failOnce: pending && !token,
        }),
      )
      const command = join(bin, 'command.mjs')
      writeFileSync(command, fakeCommands)
      chmodSync(command, 0o755)
      for (const name of ['pnpm', 'gh']) symlinkSync(command, join(bin, name))
      const before = git('status', '--porcelain')
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt === 1) {
          cwd = join(temporary, 'retry')
          execFileSync('git', ['clone', '-q', '--branch', 'main', remote, cwd])
          git('config', 'tag.gpgsign', 'false')
        }
        const execute = () =>
          execFileSync('bash', ['-euo', 'pipefail', '-c', publisher.run], {
            cwd,
            env: {
              ...process.env,
              PATH: `${bin}:${process.env.PATH}`,
              RUNNER_TEMP: runner,
              NPM_TOKEN: token,
              GH_TOKEN: 'fixture-token',
              RELEASE_FIXTURE_STATE: stateFile,
              GIT_CONFIG_GLOBAL: '/dev/null',
              GIT_CONFIG_NOSYSTEM: '1',
            },
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 10000,
          })
        if (attempt === 0 && pending && !token) {
          assert.throws(execute, (error) =>
            error.stderr.toString().includes('fixture GitHub release failure'),
          )
        } else {
          execute()
        }
      }
      const state = JSON.parse(readFileSync(stateFile, 'utf8'))
      assert.equal(state.publishCalls, 2)
      assert.deepEqual(state.published.sort(), [
        '@fixture/one@0.0.1',
        '@fixture/two@0.0.2',
      ])
      assert.deepEqual(
        state.releases.sort((a, b) => a.tag.localeCompare(b.tag)),
        [
          { tag: '@fixture/one@0.0.1', notes: 'one current notes' },
          { tag: '@fixture/two@0.0.2', notes: 'two current notes' },
        ],
      )
      const pushed = new Set(
        git('ls-remote', '--tags', remote)
          .split('\n')
          .map((line) => line.split('refs/tags/')[1].replace(/\^\{\}$/, '')),
      )
      assert.deepEqual([...pushed].sort(), state.published.sort())
      assert.equal(
        git('status', '--porcelain'),
        before,
        'pending changesets and reviewed manifests must remain untouched',
      )
    })
  }
}

test('an empty publication leaves GitHub releases untouched', (t) => {
  const temporary = mkdtempSync(join(tmpdir(), 'release-workflow-empty-'))
  t.after(() => rmSync(temporary, { recursive: true, force: true }))
  const cwd = join(temporary, 'work')
  const bin = join(temporary, 'bin')
  const runner = join(temporary, 'runner')
  for (const directory of [cwd, bin, runner]) mkdirSync(directory)
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' })
  git('init', '-q')
  git('config', 'user.name', 'Release fixture')
  git('config', 'user.email', 'fixture@example.invalid')
  git('config', 'commit.gpgsign', 'false')
  const directory = join(cwd, 'packages', 'private')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'package.json'), '{"private":true}')
  git('add', '.')
  git('commit', '-qm', 'No public packages')
  for (const [name, status] of [
    ['pnpm', 0],
    ['gh', 99],
  ]) {
    const file = join(bin, name)
    writeFileSync(file, `#!/bin/sh\nexit ${status}\n`)
    chmodSync(file, 0o755)
  }
  const publisher = release.jobs.release.steps.find(
    (step) => step.name === 'Publish packages',
  )
  execFileSync('bash', ['-euo', 'pipefail', '-c', publisher.run], {
    cwd,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      RUNNER_TEMP: runner,
      NPM_TOKEN: '',
    },
    stdio: 'pipe',
    timeout: 10000,
  })
})
