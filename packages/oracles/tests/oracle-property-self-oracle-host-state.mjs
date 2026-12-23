/**
 * @template {object} T
 * @param {{worker: T, scope: string} | undefined} host
 * @param {T} failed
 */
export function retainActiveHost(host, failed) {
  return host?.worker === failed ? undefined : host
}
