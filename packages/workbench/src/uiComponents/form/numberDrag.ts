export function numberDragScale(
  event: {shiftKey: boolean; altKey: boolean},
  supportsPrecision: boolean,
): number {
  if (supportsPrecision && event.shiftKey) return 0.1
  return event.altKey ? 0.1 : 1
}

export function snapNumber(value: number, step: number | undefined): number {
  if (!step || !Number.isFinite(step) || step <= 0) return value
  return Number((Math.round(value / step) * step).toPrecision(15))
}
