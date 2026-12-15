import UnitBezier from 'timing-function/lib/UnitBezier'

// [x1, y1, x2, y2] maps normalized scene time to source time within one cycle.
// Keeping both axes in the unit square makes the mapping invertible for foot locks.
export type PlaybackCurve = [number, number, number, number]

export function isPlaybackCurve(value: unknown): value is PlaybackCurve {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    [0, 1, 2, 3].every(
      (i) => Number.isFinite(value[i]) && value[i] >= 0 && value[i] <= 1,
    )
  )
}

const solvers = new WeakMap<
  PlaybackCurve,
  {forward: UnitBezier; inverse: UnitBezier}
>()

/** Preserve whole cycles, including contacts starting in the preceding cycle. */
export function remapCycle(
  curve: PlaybackCurve | undefined,
  phase: number,
  inverse = false,
): number {
  if (!curve || Number.isInteger(phase)) return phase
  const [x1, y1, x2, y2] = curve
  if (x1 === y1 && x2 === y2) return phase
  let pair = solvers.get(curve)
  if (!pair) {
    pair = {
      forward: new UnitBezier(...curve),
      inverse: new UnitBezier(y1, x1, y2, x2),
    }
    solvers.set(curve, pair)
  }
  const cycle = Math.floor(phase)
  return (
    cycle + (inverse ? pair.inverse : pair.forward).solveSimple(phase - cycle)
  )
}

export function playbackCurvePath([x1, y1, x2, y2]: PlaybackCurve) {
  return `M0 100 C${100 * x1} ${100 - 100 * y1} ${100 * x2} ${
    100 - 100 * y2
  } 100 0`
}
