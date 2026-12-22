// Compilation is the expensive builtin in the controlled host. A file's
// unchanged source reuses its compiled value across fresh receiving graphs;
// replacing that file invalidates only its own cached value.
export function createSourceCompiler(transform) {
  const compiled = new Map()
  return (file, text) => {
    const previous = compiled.get(file)
    if (previous?.text === text) return previous.value
    const value = transform(file, text)
    compiled.set(file, { text, value })
    return value
  }
}
