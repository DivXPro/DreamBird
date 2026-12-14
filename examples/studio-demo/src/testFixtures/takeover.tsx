import React, {useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {StudioViewport, useStudio, type StudioHandle} from '@dreamerbird/studio'

import {bridgeConfigFromEnv} from '../agentBridge'

declare global {
  interface Window {
    takeoverHost: StudioHandle & {commits: readonly unknown[]}
    takeoverPlacement: (objectId: string) => Promise<number[] | null>
    takeoverAnkles: (objectId: string) => Promise<number[][] | null>
  }
}

const commits: unknown[] = []
const saved = sessionStorage.getItem('takeover-modeling')
const initialState = saved ? JSON.parse(saved) : undefined
const options = new URLSearchParams(location.search)
const captureOnly = options.has('capture')
const bridge = options.has('bridge') ? bridgeConfigFromEnv() : undefined

function TakeoverHost() {
  const handle = useStudio({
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
      },
    },
    ui: {locale: 'en'},
  })

  useEffect(() => {
    if (handle.ready) window.takeoverHost = {...handle, commits}
  }, [handle])

  if (handle.error) return <p role="alert">{handle.error.message}</p>
  return handle.ready ? <StudioViewport {...handle.sceneProps} /> : null
}

createRoot(document.getElementById('root')!).render(<TakeoverHost />)

// Test-only observation of the evaluated placement, without changing scene state.
window.takeoverPlacement = async (objectId) => {
  const [{getSceneSheetObject}, {getPlacementInstanceForObject}] =
    await Promise.all([
      import(
        '../../../../packages/studio/src/scene/agent/runtime/objectRuntime'
      ),
      import('../../../../packages/studio/src/scene/PlacementManager'),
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
        '../../../../packages/studio/src/scene/agent/runtime/objectRuntime'
      ),
      import('../../../../packages/studio/src/scene/PlacementManager'),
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
