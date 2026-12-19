import type {OutlineMenuItem} from '@dreamerbird/core/types/public'

// Host code runs in the browser. Only commands emitted by its public
// transaction go to the authority. Re-check the menu's original session.
export function guardedMenu(
  items: readonly OutlineMenuItem[] | undefined,
  current: () => boolean,
) {
  return items?.map((item) => ({
    ...item,
    enabled: item.enabled !== false && current(),
    onSelect() {
      if (item.enabled !== false && current()) item.onSelect()
    },
  }))
}
