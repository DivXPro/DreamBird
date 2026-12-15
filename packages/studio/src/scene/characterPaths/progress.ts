import UnitBezier from 'timing-function/lib/UnitBezier'

/** Time is relative to the clip. Handles follow Theatre's incoming/outgoing convention. */
export type ProgressKey = {
  time: number
  value: number
  interpolation: 'linear' | 'hold' | 'bezier'
  handles?: [number, number, number, number]
}
export const defaultHandles: NonNullable<ProgressKey['handles']> = [
  0.5, 1, 0.5, 0,
]
export function progressRamp(start = 0, end = 100): ProgressKey[] {
  return [
    {time: 0, value: start, interpolation: 'linear'},
    {time: 1, value: end, interpolation: 'linear'},
  ]
}

export function validCurve(
  input: unknown,
  unwrapped = false,
): input is ProgressKey[] {
  return (
    Array.isArray(input) &&
    input.length >= 2 &&
    input[0]?.time === 0 &&
    input[input.length - 1]?.time === 1 &&
    input.every(
      (key, i) =>
        key &&
        Number.isFinite(key.time) &&
        (!i || key.time > input[i - 1].time) &&
        Number.isFinite(key.value) &&
        (unwrapped || (key.value >= 0 && key.value <= 100)) &&
        ['linear', 'hold', 'bezier'].includes(key.interpolation) &&
        (key.handles === undefined ||
          (Array.isArray(key.handles) &&
            key.handles.length === 4 &&
            key.handles.every(
              (v: number, j: number) =>
                Number.isFinite(v) && (j % 2 || (v >= 0 && v <= 1)),
            ))),
    )
  )
}

const solvers = new WeakMap<
  ProgressKey,
  {right: ProgressKey; solver: UnitBezier}
>()
export function sampleProgress(
  keys: readonly ProgressKey[],
  time: number,
): number {
  if (time <= 0) return keys[0]!.value
  if (time >= 1) return keys[keys.length - 1]!.value
  let low = 0,
    high = keys.length - 1
  while (high - low > 1) {
    const mid = (low + high) >>> 1
    if (keys[mid]!.time <= time) low = mid
    else high = mid
  }
  const a = keys[low]!,
    b = keys[high]!
  if (a.interpolation === 'hold' || time === a.time) return a.value
  let t = (time - a.time) / (b.time - a.time)
  if (a.interpolation === 'bezier') {
    let cached = solvers.get(a)
    if (cached?.right !== b) {
      const left = a.handles ?? defaultHandles
      const right = b.handles ?? defaultHandles
      cached = {
        right: b,
        solver: new UnitBezier(left[2], left[3], right[0], right[1]),
      }
      solvers.set(a, cached)
    }
    t = cached.solver.solveSimple(t)
  }
  return a.value + (b.value - a.value) * t
}

export function setProgressKey(
  keys: ProgressKey[],
  time: number,
  value: number,
): ProgressKey[] {
  const index = keys.findIndex((k) => Math.abs(k.time - time) < 1e-8)
  const next = [...keys]
  if (index >= 0) next[index] = {...keys[index]!, value}
  else {
    const right = keys.findIndex((k) => k.time > time)
    next.splice(right, 0, {
      time,
      value,
      interpolation: keys[right - 1]!.interpolation,
    })
  }
  return next
}
