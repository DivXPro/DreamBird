import type {ISheet} from '@dreamerbird/core'

// A separate non-animated registry keeps layout edits independent of names and
// collection synchronization. Use stable object keys, never translated labels.
export function treeRegistry(sheet: ISheet) {
  return sheet.object('Workbench / Tree', {layout: ''}, {hideFromOutline: true})
}

export function parseTreeLayout(raw: string) {
  const keys = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((key) => typeof key === 'string') : []
  try {
    const data = JSON.parse(raw || '{}')
    return {order: keys(data.order), hidden: keys(data.hidden)}
  } catch {
    return {order: [], hidden: []}
  }
}

export function moveRows(
  order: string[],
  moving: string[],
  target: string,
  after: boolean,
) {
  const selected = new Set(moving)
  if (selected.has(target) || !order.includes(target)) return order
  const rest = order.filter((key) => !selected.has(key))
  rest.splice(rest.indexOf(target) + Number(after), 0, ...moving)
  return rest
}

export function selectRows(
  visible: string[],
  selected: string[],
  anchor: string | undefined,
  clicked: string,
  toggle: boolean,
  range: boolean,
) {
  const from = anchor === undefined ? -1 : visible.indexOf(anchor)
  const to = visible.indexOf(clicked)
  if (range && from >= 0 && to >= 0) {
    const span = visible.slice(Math.min(from, to), Math.max(from, to) + 1)
    return toggle ? [...new Set([...selected, ...span])] : span
  }
  if (!toggle) return [clicked]
  return selected.includes(clicked)
    ? selected.filter((key) => key !== clicked)
    : [...selected, clicked]
}
