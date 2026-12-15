import {createContext, useContext, useMemo, useSyncExternalStore} from 'react'
import type {ISheet} from '@dreamerbird/core'
import {parseTreeLayout, treeRegistry} from '../runtime'

export const HiddenObjects = createContext<ReadonlySet<string>>(new Set())

export function useTreeVisibility(sheet: ISheet) {
  const registry = useMemo(() => treeRegistry(sheet), [sheet])
  const raw = useSyncExternalStore(
    useMemo(
      () => (notify: () => void) => registry.onValuesChange(notify),
      [registry],
    ),
    () => registry.value.layout,
  )
  return useMemo(() => new Set(parseTreeLayout(raw).hidden), [raw])
}

export function useObjectVisible(key: string) {
  return !useContext(HiddenObjects).has(key)
}
