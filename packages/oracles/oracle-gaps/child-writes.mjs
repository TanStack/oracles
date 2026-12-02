// What a test's own child processes read and write, at any depth. The harness
// (capture-setup.mjs) preloads this file into every Node process that a test
// starts (`--import` in NODE_OPTIONS, which each child passes on to its own
// children) and names a log per copy (ORACLE_GAPS_CHILD_WRITES). Each line is
// a JSON array, written as the process makes the call:
//   ["R", key, hash]  a read of the input `key`, hashed now, before the read;
//   ["W", key]        a write of the file `key`, which makes it the tree's own
//                     output, so a later read of it is no input.
// An append reads the text it adds to, then writes (`R` and then `W`), so the
// text is an input and the file is still the tree's output after the write.
// The copy folds the log in order (capture-setup.mjs, foldChildren): a read
// the tree had not written is an input of the test, whichever process made
// it (maintainer decisions "Own writes aren't inputs", 2026-11-17, "Optimize
// #133 before merging", 2026-11-19; review of #133, F-2). An environment
// variable is the CLI's to watch: the whole environment restarts the daemon.
// The log is written through a file descriptor, which no wrapper watches.
import { openSync, writeSync } from 'node:fs'
import { inputHash, watchReads } from './inputs.mjs'

const log = process.env.ORACLE_GAPS_CHILD_WRITES
if (log) {
  const fd = openSync(log, `a`)
  const put = (line) => writeSync(fd, `${JSON.stringify(line)}\n`)
  watchReads((key, write) => {
    if (key.startsWith(`env:`)) return
    if (write !== true) put([`R`, key, inputHash(key)])
    if (write) put([`W`, key])
  })
}
