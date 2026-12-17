import React, {useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {
  WorkbenchViewport,
  createLocalSceneSync,
  loadSceneSyncState,
  useWorkbench,
  type WorkbenchHandle,
} from '@dreamerbird/workbench'

import {bridgeConfigFromEnv} from '../agentBridge'

declare global {
  interface Window {
    takeoverHost: WorkbenchHandle & {commits: readonly unknown[]}
    takeoverSync?: ReturnType<typeof createLocalSceneSync>
    takeoverObserverEvents: number[]
    takeoverCapturedSnapshot: unknown
    takeoverObservers: Record<
      string,
      ReturnType<WorkbenchHandle['openObserver']>
    >
    takeoverPlacement: (objectId: string) => Promise<number[] | null>
    takeoverAnkles: (objectId: string) => Promise<number[][] | null>
  }
}

window.takeoverObservers = {}
const commits: unknown[] = []
const saved = sessionStorage.getItem('takeover-modeling')
const initialState = saved ? JSON.parse(saved) : undefined
const options = new URLSearchParams(location.search)
const local = options.has('localSync')
  ? createLocalSceneSync(initialState, 'playground')
  : undefined
const confirmed = local ? loadSceneSyncState(local.adapter) : undefined
if (local) window.takeoverSync = local
const captureOnly = options.has('capture')
const bridge = options.has('bridge') ? bridgeConfigFromEnv() : undefined

function TakeoverHost() {
  const handle = useWorkbench({
    project: 'Takeover',
    ...(bridge ? {agent: {bridge}} : {}),
    storage: options.has('bake') ? {namespace: 'modeling-bake'} : false,
    modeling: {enabled: options.has('modeling')},
    scene: {captureOnly, includeDemoModel: false},
    state: {
      initialState,
      throttleMs: 60_000,
      onStateChange: (content) => {
        commits.push(content)
        if (confirmed)
          return confirmed.then((sync) => sync.onStateChange(content))
      },
    },
    ui: {locale: 'en'},
  })

  useEffect(() => {
    if (handle.ready) window.takeoverHost = {...handle, commits}
  }, [handle])

  if (handle.error) return <p role="alert">{handle.error.message}</p>
  return handle.ready ? <WorkbenchViewport {...handle.sceneProps} /> : null
}

createRoot(document.getElementById('root')!).render(<TakeoverHost />)

// Test-only observation of the evaluated placement, without changing scene state.
window.takeoverPlacement = async (objectId) => {
  const [{getSceneSheetObject}, {getPlacementInstanceForObject}] =
    await Promise.all([
      import(
        '../../../../packages/workbench/src/scene/agent/runtime/objectRuntime'
      ),
      import('../../../../packages/workbench/src/scene/PlacementManager'),
    ])
  const object = getSceneSheetObject(
    objectId as Parameters<typeof getSceneSheetObject>[0],
  )
  const instance = object && getPlacementInstanceForObject(object)?.instance
  if (!instance?.parent) return null
  instance.parent.updateWorldMatrix(true, false)
  return instance.parent.getWorldPosition(instance.position.clone()).toArray()
}

window.takeoverAnkles = async (objectId) => {
  const [{getSceneSheetObject}, {getPlacementInstanceForObject}] =
    await Promise.all([
      import(
        '../../../../packages/workbench/src/scene/agent/runtime/objectRuntime'
      ),
      import('../../../../packages/workbench/src/scene/PlacementManager'),
    ])
  const object = getSceneSheetObject(
    objectId as Parameters<typeof getSceneSheetObject>[0],
  )
  const instance = object && getPlacementInstanceForObject(object)?.instance
  if (!instance) return null
  const feet = ['LeftFoot', 'RightFoot'].map((name) => {
    let foot: typeof instance | undefined
    instance.traverse((node) => {
      if (node.name.endsWith(name)) foot = node as typeof instance
    })
    return foot
  })
  if (!feet[0] || !feet[1]) return null
  instance.updateWorldMatrix(true, true)
  return feet.map((foot) =>
    foot!.getWorldPosition(instance.position.clone()).toArray(),
  )
}
