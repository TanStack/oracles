// Keep command selection separate from module loading and process signals.
// Each handler receives only the arguments after its command name.
export async function dispatchCommand(argv, handlers) {
  const [command, ...args] = argv
  if (command === 'map') await handlers.map(args)
  else if (command === 'start' || command === 'watch' || command === 'stop')
    await handlers.background(command, args)
  else await handlers.check()
}
