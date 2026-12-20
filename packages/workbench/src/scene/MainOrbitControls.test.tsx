/*
 * @jest-environment jsdom
 */
import React from 'react'
import {act} from 'react'
import ReactDOM from 'react-dom/client'
import {PerspectiveCamera, Vector3} from 'three'
import type {MainOrbitControls as MainOrbitControlsComponent} from './WorkbenchViewport'

let orbitProps: Record<string, unknown> | undefined

jest.doMock('@react-three/drei', () => ({
  __esModule: true,
  OrbitControls: React.forwardRef(function OrbitControlsMock(
    props: Record<string, unknown>,
    _ref: React.ForwardedRef<unknown>,
  ) {
    orbitProps = props
    return null
  }),
}))

jest.doMock('@react-three/fiber', () => {
  const domElement = document.createElement('canvas')
  return {
    __esModule: true,
    Canvas: () => null,
    useFrame: () => {},
    useThree: (
      selector: (state: {
        invalidate: () => void
        gl: {domElement: HTMLCanvasElement}
      }) => unknown,
    ) => selector({invalidate: () => {}, gl: {domElement}}),
  }
})

jest.doMock('./agent/runtime/directorView', () => ({
  registerDirectorView: () => () => {},
}))

const {MainOrbitControls} = require('./WorkbenchViewport') as {
  MainOrbitControls: typeof MainOrbitControlsComponent
}

test('keeps the director camera at a recoverable distance from its target', async () => {
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = ReactDOM.createRoot(container)
  const camera = new PerspectiveCamera()

  try {
    await act(async () => {
      root.render(
        <MainOrbitControls
          camera={camera}
          target={new Vector3(0, 0.9, 0)}
          enabled
          roamActive={false}
          roamSpeed={3}
          onRoamSpeedChange={() => {}}
          onRoamExit={() => {}}
        />,
      )
    })

    expect(orbitProps?.minDistance).toBeGreaterThan(0)
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})
