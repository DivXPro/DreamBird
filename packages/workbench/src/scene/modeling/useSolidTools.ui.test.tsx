/*
 * @jest-environment jsdom
 */
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Mesh, Scene} from 'three'
import {ModelingRuntime} from './runtime'
import {faceSelection} from './selection'
import {bindMesh} from './mesh'
import type {SolidController} from './commands'
import {solidShortcut, useSolidTools, type SolidTools} from './useSolidTools'
import {box} from './document'
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

test('M25 Tab opens the selected meshes, keeps membership across reorder and exits together', () => {
  const runtime = new ModelingRuntime({enabled: true})
  const scene = new Scene()
  const root = createRoot(document.createElement('div'))
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  const members = ['a', 'b', 'outside'].map((objectKey) => {
    const controller = {
      object: {address: {objectKey}},
      subscribe: () => () => {},
      read: () => ({status: 'ready', shape: box}),
      revision: () => '',
      inspecting: () => false,
    } as unknown as SolidController
    const mesh = new Mesh()
    bindMesh(mesh, {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      normals: new Float32Array(9),
      uv: new Float32Array(6),
      indices: new Uint32Array([0, 1, 2]),
      triangleToFace: new Uint32Array([0]),
      edgeEndpoints: new Uint32Array([0, 1, 1, 2, 2, 0]),
    })
    const faces = faceSelection(mesh, () => {})
    const unmount = runtime.mount(objectKey, scene, controller, faces)
    return {object: controller.object, faces, unmount}
  })
  let tools: SolidTools | undefined
  function Harness({indices}: {indices: number[]}) {
    tools = useSolidTools(
      runtime,
      indices.map((i) => members[i].object),
      true,
      null,
      {current: canvas},
    )
    return null
  }
  const render = (indices: number[]) =>
    act(() => root.render(<Harness indices={indices} />))
  const press = (code: string) =>
    act(() => {
      canvas.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: code.replace('Digit', ''),
          code,
          cancelable: true,
        }),
      )
    })
  canvas.onkeydown = (e) => solidShortcut(e, tools!.faces, canvas)
  const modes = () => members.map((m) => m.faces.read()?.mode)
  try {
    render([0, 1])
    press('Tab')
    expect(modes()).toEqual(['face', 'face', undefined])
    act(() => {
      tools!.faces.select('all')
    })
    const session = tools!.faces
    render([1, 0])
    expect(tools!.faces).toBe(session)
    expect(session.read()?.count).toBe(2)
    for (const [code, mode] of [
      ['Digit1', 'vertex'],
      ['Digit2', 'edge'],
      ['Digit3', 'face'],
    ]) {
      press(code)
      expect(modes()).toEqual([mode, mode, undefined])
    }
    press('Tab')
    expect(modes()).toEqual([undefined, undefined, undefined])
    press('Tab')
    act(() => members[1].unmount())
    expect(modes()).toEqual([undefined, undefined, undefined])
  } finally {
    act(() => root.unmount())
    canvas.remove()
  }
})
