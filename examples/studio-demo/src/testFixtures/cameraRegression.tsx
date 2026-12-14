import React, {useEffect, useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {StudioViewport, useStudio} from '@dreamerbird/studio'

function CameraRegressionHost() {
  const {ready, error, sceneProps, api} = useStudio({
    project: 'Space',
    storage: false,
    ui: {locale: 'en'},
    scene: {includeDemoModel: false},
  })
  const initialized = useRef(false)
  useEffect(() => {
    if (!ready || initialized.current) return
    initialized.current = true
    void api.ready.then(async () => {
      await api.primitives.create({
        kind: 'box',
        name: 'Debris 2',
        position: {x: 1, y: 0, z: 0},
      })
    })
  }, [ready, api])
  if (error) throw error
  return ready ? <StudioViewport {...sceneProps} /> : null
}

createRoot(document.getElementById('root')!).render(<CameraRegressionHost />)
