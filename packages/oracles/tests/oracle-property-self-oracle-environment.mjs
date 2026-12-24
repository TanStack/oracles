// Vitest assigns config.env values into process.env. Omitted values must be
// deleted in the isolated host before workers start, never assigned undefined
// (Node would convert that value to the string "undefined").
export function receivingEnvironment(target, requested) {
  const receiving = Object.fromEntries(
    Object.entries(requested).filter(([, value]) => value !== undefined),
  )
  for (const key of Object.keys(target))
    if (!Object.hasOwn(receiving, key)) delete target[key]
  Object.assign(target, receiving)
  return receiving
}
