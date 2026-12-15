import React, {useEffect, useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {WorkbenchViewport, useWorkbench} from '@dreamerbird/workbench'

function CameraRegressionHost() {
  const {ready, error, sceneProps, api} = useWorkbench({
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
  return ready ? <WorkbenchViewport {...sceneProps} /> : null
}

createRoot(document.getElementById('root')!).render(<CameraRegressionHost />)
