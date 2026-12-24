// A controlled provider for only the timer registration synchronous inside an
// owned request call. Worker execution and the outer test keep native clocks.
import { vi } from 'vitest'

export function captureRequestClock() {
  const nativeSet = globalThis.setTimeout
  const nativeClear = globalThis.clearTimeout
  const timers = new Map<unknown, { at: number; run: () => void }>()
  let now = 0
  let nativeDepth = 0
  const clear = vi
    .spyOn(globalThis, `clearTimeout`)
    .mockImplementation((handle) => {
      timers.delete(handle)
      nativeClear(handle)
    })
  return {
    capture<T>(start: () => T): T {
      const set = vi
        .spyOn(globalThis, `setTimeout`)
        .mockImplementation((callback, delay, ...args) => {
          if (nativeDepth) return nativeSet(callback, delay, ...args)
          const handle = nativeSet(() => {}, 0)
          timers.set(handle, {
            at: now + Number(delay ?? 0),
            run: () => callback(...args),
          })
          return handle
        })
      try {
        return start()
      } finally {
        set.mockRestore()
      }
    },
    native() {
      nativeDepth++
      return () => nativeDepth--
    },
    async advance(milliseconds: number) {
      now += milliseconds
      for (const [handle, timer] of timers)
        if (timer.at <= now) {
          timers.delete(handle)
          timer.run()
        }
      await new Promise<void>((resolve) => setImmediate(resolve))
    },
    restore() {
      clear.mockRestore()
      for (const handle of timers.keys())
        nativeClear(handle as ReturnType<typeof setTimeout>)
    },
  }
}
