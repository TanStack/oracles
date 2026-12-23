/**
 * @template {object} T
 * @template {{worker: T, scope: string}} H
 * @param {H | undefined} host
 * @param {T} failed
 */
export function retainActiveHost(host, failed) {
  return host?.worker === failed ? undefined : host
}
