import React, {useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {
  WorkbenchViewport,
  createLocalSceneSync,
  createLocalCoediting,
  createLocalJournal,
  loadSceneSyncState,
  useWorkbench,
  type WorkbenchHandle,
} from '@dreamerbird/workbench'

import {bridgeConfigFromEnv} from '../agentBridge'
import {createPlaygroundScene} from '../playgroundScene'

declare global {
  interface Window {
    takeoverHost: WorkbenchHandle & {commits: readonly unknown[]}
    takeoverCoedit?: ReturnType<typeof createLocalCoediting>
    takeoverAgent?: ReturnType<
      ReturnType<typeof createLocalCoediting>['openAgent']
    >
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
const coedit = options.has('coedit')
  ? createLocalCoediting({
      actorId: 'human',
      ...createLocalJournal(
        localStorage,
        'takeover-coedit-test',
        createPlaygroundScene(),
      ),
    })
  : undefined
if (coedit) window.takeoverCoedit = coedit
const captureOnly = options.has('capture')
const bridge = options.has('bridge') ? bridgeConfigFromEnv() : undefined

function captureWorker() {
  return new Worker(new URL('./capture.worker.ts', import.meta.url), {
    type: 'module',
  })
}
let primed: Worker | undefined
function nextWorker() {
  const worker = primed ?? captureWorker()
  primed = undefined
  return worker
}

function TakeoverHost() {
  const handle = useWorkbench({
    project: 'Takeover',
    ...(bridge ? {agent: {bridge}} : {}),
    storage: options.has('bake') ? {namespace: 'modeling-bake'} : false,
    modeling: {
      enabled: options.has('modeling'),
      workerFactory: captureOnly ? nextWorker : undefined,
    },
    scene: {captureOnly, includeDemoModel: false},
    state: coedit
      ? coedit.state
      : {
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
    if (handle.ready) {
      window.takeoverHost = {...handle, commits}
      if (coedit && !window.takeoverAgent)
        window.takeoverAgent = coedit.openAgent('assistant', handle)
    }
  }, [handle])

  if (handle.error) return <p role="alert">{handle.error.message}</p>
  return handle.ready ? <WorkbenchViewport {...handle.sceneProps} /> : null
}

function mountHost() {
  createRoot(document.getElementById('root')!).render(<TakeoverHost />)
}
if (captureOnly && options.has('modeling')) {
  const worker = captureWorker()
  worker.onmessage = ({data}) => {
    if (data !== 'capture-ready') return
    worker.onmessage = null
    primed = worker
    mountHost()
  }
  worker.onerror = () => {
    worker.terminate()
    mountHost()
  }
  window.addEventListener('pagehide', () => primed?.terminate(), {once: true})
} else mountHost()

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
