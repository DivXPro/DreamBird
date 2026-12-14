import React, {useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {StudioViewport, useStudio, type StudioHandle} from '@dreamerbird/studio'

import {bridgeConfigFromEnv} from '../agentBridge'

declare global {
  interface Window {
    takeoverHost: StudioHandle & {commits: readonly unknown[]}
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
