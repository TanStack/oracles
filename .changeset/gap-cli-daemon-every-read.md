---
'@tanstack/oracles': patch
---

A check through `--daemon` now treats each tracked read as an input of the runs that made it, so after any change to a tracked input it reports what a cold run reports. Reads that stay untracked are listed below. Before, the daemon reused a run that read the old input. The new inputs are a file that a test reads through `fs` outside the package or under `node_modules`, or through `createReadStream`; a directory that a test lists (`readdir`, `opendir`, and their sync and `fs/promises` forms), by its entries; an environment variable that a test reads (or the set of variable names, when a test lists them); and a file or variable that Vitest, Vite, or the config reads in the CLI's process, while it loads or in a hook of any plugin, Vite's own included, such as the `tsconfig.json` that Vite's esbuild plugin reads or a sidecar file that a plugin writes into the code it transforms.

The daemon now runs each check in the environment of the CLI that asked for it. A check from another environment, or after a file that Vitest, the config, or a plugin read or wrote has changed, starts a new daemon. Because Vitest and Vite read every environment variable while they start, any change to the environment runs every unit again, as a cold run does.

Each check now hashes every file input from its content, so an edit that keeps a file's size and modification time, as `cp -p`, `rsync -t`, or `touch -r` leave it, is no longer missed. A test that stats a file by its size or times has that metadata as an input too, while a directory's stat is an input by its kind alone.

A file that a test, or a Node process or worker thread it started at any depth, wrote before the test read it is the test's own output and no input, so a test whose child writes a temporary file is reused on an unchanged check.

Not every read is tracked yet. These stay untracked, and the README lists them: a read through a file descriptor, a link's target, the other stat calls, `glob`, `copyFile` and `cp`; a directory's own metadata; a child process started with an environment that drops `NODE_OPTIONS`, and a writer that is not Node. Run the check cold after an edit to one of them. Vitest's own discovery listings are left out on purpose.

The CLI sends its environment to its daemon's socket only when this user owns that socket, so another user's listener in the shared temporary directory cannot receive it.
