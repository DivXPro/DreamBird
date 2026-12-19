import {nanoid} from 'nanoid'
import {useCallback, useEffect, useState, useRef} from 'react'
import type {SceneIndex} from './domainScene'
import {
  onGizmoRegistryChange,
  loadLibraryModel,
  type PlacingState,
} from '../PlacementManager'
import {disposeObjectTree} from '../assetLibrary/dispose'
import type {ModelEntry} from '../assetLibrary/types'
import type {SharedWorkbench} from './sharedUi'
import type {Vec3Like} from '../pathModel'
import {seedAssetsManifest} from '../assetLibrary/seedAssetsManifest'

const ids = new Set(
  seedAssetsManifest.models.map(
    (model) => model.entryId ?? 'seed-model-' + model.contentHash,
  ),
)
export function catalogModel(entry: ModelEntry) {
  return (
    (ids.has(entry.id) && entry.blobId.startsWith('catalog:models/')) ||
    (/^model-[a-f0-9]{64}$/.test(entry.id) &&
      entry.blobId === 'project:' + entry.id)
  )
}

// The editable targets omit locked and unsupported objects. Read only registry
// metadata here so naming a model does not decode every mesh in the scene.
export function placementName(label: string, state: unknown) {
  const scene = (state as SceneIndex['project']).sheetsById.Scene
  const objects = scene.staticOverrides.byObject
  const names = new Set([
    'Key Light',
    'Cameras',
    'Anchors',
    'Paths',
    'Placements',
    'Workbench / Outline',
    ...Object.keys(objects),
    ...Object.keys(scene.sequence?.tracksByObject ?? {}),
    ...Object.getOwnPropertyNames(Object.prototype),
    'prototype',
  ])
  for (const [registry, field] of [
    ['Placements', 'key'],
    ['Cameras', 'cameraKey'],
    ['Paths', 'pathKey'],
    ['Anchors', ''],
  ] as const) {
    const list = objects[registry]?.list
    if (typeof list !== 'string') continue
    for (const entry of JSON.parse(list))
      names.add(field ? entry[field] : entry)
  }
  const stem =
    label
      .replace(/[\x00-\x1f/]/g, ' ')
      .trim()
      .slice(0, 54)
      .trim() || 'Model'
  let name = stem
  for (let i = 2; names.has(name); i++) name = stem + ' ' + i
  return name
}

type Draft = {
  owner: SharedWorkbench
  uid: string
  entry: ModelEntry
  revision: number
  mode: 'click' | 'drag'
}

// Keep the ghost transient. Only a confirmed drop becomes a placement, and its
// identity and base revision come from the start of this specific gesture.
export function useNativePlacement(shared?: SharedWorkbench) {
  const [draft, setDraft] = useState<Draft>()
  const [preview, setPreview] = useState<PlacingState | null>(null)
  const pending = useRef<Draft | undefined>(undefined)
  const selection = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => selection.current?.(), [shared])
  const cancel = useCallback(() => {
    selection.current?.()
    pending.current = undefined
    setDraft(undefined)
    setPreview(null)
  }, [])
  const start = useCallback(
    (entry: ModelEntry, mode: Draft['mode']) => {
      selection.current?.()
      const uid = nanoid()
      if (!shared?.acceptsTarget(uid, 'place_model') || !catalogModel(entry)) {
        cancel()
        return false
      }
      const next = {
        entry,
        mode,
        uid,
        owner: shared,
        revision: shared.view().revision,
      }
      pending.current = next
      setDraft(next)
      setPreview({
        label: entry.name,
        source: {type: 'library', entryId: entry.id},
        mode,
        point: null,
        loaded: null,
      })
      return true
    },
    [shared, cancel],
  )
  useEffect(() => {
    if (!draft) return
    if (draft.owner !== shared) {
      cancel()
      return
    }
    let active = true
    let loaded: Awaited<ReturnType<typeof loadLibraryModel>> | undefined
    void loadLibraryModel(draft.entry.id).then(
      (model) => {
        if (!active || draft !== pending.current) {
          disposeObjectTree(model.group)
          return
        }
        loaded = model
        setPreview((current) =>
          current && 'mode' in current ? {...current, loaded: model} : null,
        )
      },
      () => {
        if (active && draft === pending.current) cancel()
      },
    )
    return () => {
      active = false
      if (loaded) disposeObjectTree(loaded.group)
    }
  }, [draft, cancel, shared])
  const confirm = useCallback(
    (point: Vec3Like) => {
      const current = pending.current
      cancel()
      if (
        !current ||
        current.owner !== shared ||
        !shared.acceptsTarget(current.uid, 'place_model')
      )
        return
      const {entry, uid, revision} = current
      const snapshot = shared.view().snapshot
      if (!snapshot || snapshot.revision !== revision) return
      const name = placementName(entry.name, snapshot.state)
      const version = shared.selectionVersion()
      let unsubscribe: (() => void) | undefined
      let timeout: ReturnType<typeof setTimeout> | undefined
      const stop = () => {
        unsubscribe?.()
        clearTimeout(timeout)
        if (selection.current === stop) selection.current = undefined
      }
      selection.current = stop
      const trySelect = () => {
        if (
          selection.current !== stop ||
          shared.selectionVersion() !== version ||
          shared.select(uid)
        ) {
          stop()
          return true
        }
        return false
      }
      void shared
        .submitTarget(
          {
            uid,
            operation: 'place_model',
            args: [entry.id, [point.x, point.y, point.z]],
            options: {name},
          },
          revision,
        )
        .then((ok) => {
          if (!ok) return stop()
          if (trySelect()) return
          // A committed placement can precede the GLB mount. Never take focus
          // back after another selection or a newer gesture.
          unsubscribe = onGizmoRegistryChange(trySelect)
          timeout = setTimeout(stop, 30000)
        }, stop)
    },
    [cancel, shared],
  )
  return {
    preview: shared && shared === draft?.owner ? preview : null,
    start,
    cancel,
    confirm,
  }
}
