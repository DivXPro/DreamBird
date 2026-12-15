/* @jest-environment jsdom */

import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  Scene,
  Vector3,
} from 'three'
import type {WebGLRenderer} from 'three'
import {bindBoxSelect, claimGizmoDrag} from './boxSelect'
import type {BoxSelectMode, BoxSelectRect} from './boxSelect'
import {selectObjectsInBox} from './boxSelectPicking'
import {registerEditorOnly} from './editorOnly'

test('picks a visible mesh by its pixels even when its origin is outside the box', () => {
  const scene = new Scene()
  const camera = new OrthographicCamera(-5, 5, 5, -5, 1, 30)
  camera.position.z = 10
  const originalMaterial = new MeshBasicMaterial()
  const front = new Mesh(new BoxGeometry(6, 1, 1), originalMaterial)
  front.position.x = 2
  const back = new Mesh(new BoxGeometry(6, 1, 1), originalMaterial)
  back.position.set(2, 0, -5)
  const handle = new Group()
  handle.position.x = -1
  const hidden = new Group()
  hidden.visible = false
  const hiddenMesh = new Mesh(front.geometry, originalMaterial)
  hidden.add(hiddenMesh)
  const helper = new Mesh(front.geometry, originalMaterial)
  const unregistered = new Mesh(front.geometry, originalMaterial)
  const unregister = registerEditorOnly(helper)
  scene.add(front, back, handle, hidden, helper, unregistered)
  const draw = jest.fn((_scene: Scene, pickCamera: OrthographicCamera) => {
    const projected = handle.getWorldPosition(new Vector3()).project(pickCamera)
    expect(projected.x).toBeCloseTo(0)
    expect(projected.y).toBeCloseTo(0)
    expect(front.material.color.r).toBeCloseTo(2 / 255)
    expect(back.material.color.r).toBeCloseTo(1 / 255)
    expect(unregistered.material.color.r).toBe(0)
    expect(front.material.depthTest).toBe(true)
    expect(helper.material.visible).toBe(false)
    expect(hiddenMesh.material).toBe(originalMaterial)
  })
  const setRenderTarget = jest.fn()
  const gl = {
    domElement: {getBoundingClientRect: () => ({width: 100, height: 100})},
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: jest.fn(),
    getClearAlpha: () => 1,
    setRenderTarget,
    setClearColor: jest.fn(),
    shadowMap: {enabled: true},
    autoClear: true,
    clear: jest.fn(),
    render: draw,
    readRenderTargetPixels: (
      _target: unknown,
      _left: number,
      _top: number,
      _width: number,
      _height: number,
      pixels: Uint8Array,
    ) => {
      pixels[0] = 2
    },
  } as unknown as WebGLRenderer

  try {
    expect(
      selectObjectsInBox(
        [
          ['back', back],
          ['front', front],
          ['handle', handle],
          ['hidden', hiddenMesh],
        ],
        scene,
        camera,
        gl,
        {left: 30, top: 45, width: 20, height: 10},
      ),
    ).toEqual(['front', 'handle'])
    expect(draw).toHaveBeenCalledTimes(1)
    expect(setRenderTarget).toHaveBeenLastCalledWith(null, 0, 0)
    expect(front.material).toBe(originalMaterial)
    expect(back.material).toBe(originalMaterial)
    expect(helper.material).toBe(originalMaterial)
    expect(gl.shadowMap.enabled).toBe(true)
  } finally {
    unregister()
  }
})

function bindTestViewport(transforming = () => false) {
  const container = document.createElement('div')
  const canvas = container.appendChild(document.createElement('canvas'))
  document.body.appendChild(container)
  jest.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    left: 10,
    top: 20,
    right: 110,
    bottom: 120,
    width: 100,
    height: 100,
  } as DOMRect)
  const select = jest.fn<void, [BoxSelectRect, BoxSelectMode]>()
  const onRectChange = jest.fn()
  const off = bindBoxSelect(canvas, select, onRectChange, transforming)
  return {
    canvas,
    select,
    onRectChange,
    dispose() {
      off()
      container.remove()
    },
  }
}

test.each([
  [false, 'replace'],
  [true, 'add'],
] as const)('dragging empty space selects with Shift %s', (shift, mode) => {
  const {canvas, select, onRectChange, dispose} = bindTestViewport()
  try {
    expect(pointer('pointerdown', canvas, 20, 30, 0, shift)).toBe(true)
    expect(pointer('pointermove', canvas, 70, 80, 0, shift)).toBe(false)
    expect(onRectChange).toHaveBeenLastCalledWith({
      left: 10,
      top: 10,
      width: 50,
      height: 50,
    })
    const release = jest.fn()
    document.addEventListener('pointerup', release, {once: true})
    expect(pointer('pointerup', canvas, 70, 80, 0, shift)).toBe(false)
    expect(release).toHaveBeenCalledTimes(1)
    expect(select).toHaveBeenCalledWith(
      {left: 10, top: 10, width: 50, height: 50},
      mode,
    )
    expect(pointer('click', canvas, 70, 80)).toBe(false)
  } finally {
    dispose()
  }
})

test('moving focus from a button to the canvas keeps the drag until window blur', () => {
  const {canvas, select, onRectChange, dispose} = bindTestViewport()
  const button = document.body.appendChild(document.createElement('button'))
  try {
    button.focus()
    pointer('pointerdown', canvas, 20, 30)
    button.blur()
    pointer('pointermove', canvas, 70, 80)
    expect(onRectChange).toHaveBeenLastCalledWith({
      left: 10,
      top: 10,
      width: 50,
      height: 50,
    })
    window.dispatchEvent(new Event('blur'))
    expect(onRectChange).toHaveBeenLastCalledWith(null)
    pointer('pointerup', canvas, 70, 80)
    expect(select).not.toHaveBeenCalled()
  } finally {
    button.remove()
    dispose()
  }
})

test('Escape cancels a direct drag without changing selection', () => {
  const {canvas, select, onRectChange, dispose} = bindTestViewport()
  try {
    pointer('pointerdown', canvas, 20, 30)
    pointer('pointermove', canvas, 70, 80)
    key('Escape')
    pointer('pointerup', canvas, 70, 80)
    expect(pointer('click', canvas, 70, 80)).toBe(false)
    expect(onRectChange).toHaveBeenLastCalledWith(null)
    expect(select).not.toHaveBeenCalled()
  } finally {
    dispose()
  }
})

test('a gizmo can claim the drag before the first move', () => {
  const {canvas, select, dispose} = bindTestViewport()
  try {
    expect(pointer('pointerdown', canvas, 20, 30)).toBe(true)
    claimGizmoDrag(canvas)
    expect(pointer('pointermove', canvas, 70, 80)).toBe(true)
    expect(pointer('pointerup', canvas, 70, 80)).toBe(true)
    expect(pointer('click', canvas, 70, 80)).toBe(true)
    expect(select).not.toHaveBeenCalled()
  } finally {
    dispose()
  }
})

test('a click on empty space passes through', () => {
  const {canvas, select, dispose} = bindTestViewport()
  try {
    expect(pointer('pointerdown', canvas, 20, 30)).toBe(true)
    expect(pointer('pointerup', canvas, 20, 30)).toBe(true)
    expect(pointer('click', canvas, 20, 30)).toBe(true)
    expect(select).not.toHaveBeenCalled()
  } finally {
    dispose()
  }
})

function pointer(
  type: string,
  target: EventTarget,
  clientX: number,
  clientY: number,
  button = 0,
  shiftKey = false,
) {
  const event = new MouseEvent(type, {
    button,
    clientX,
    clientY,
    shiftKey,
    bubbles: true,
    cancelable: true,
  })
  Object.defineProperty(event, 'pointerId', {value: 1})
  return target.dispatchEvent(event)
}

function key(code: string) {
  window.dispatchEvent(new KeyboardEvent('keydown', {code, cancelable: true}))
}

test.each([
  [0, false, 'add'],
  [0, true, 'subtract'],
  [1, false, 'subtract'],
] as const)(
  'B starts a box drag with button %s and Shift %s',
  (button, shift, mode) => {
    const {canvas, select, onRectChange, dispose} = bindTestViewport()
    try {
      pointer('pointerover', canvas, 80, 90)
      key('KeyB')
      expect(pointer('pointerdown', canvas, 80, 90, button)).toBe(false)
      pointer('pointermove', canvas, 20, 60, button)
      expect(onRectChange).toHaveBeenLastCalledWith({
        left: 10,
        top: 40,
        width: 60,
        height: 30,
      })
      pointer('pointerup', document.body, 5, 60, button, shift)
      expect(select).toHaveBeenCalledTimes(1)
      expect(select).toHaveBeenCalledWith(
        {left: 0, top: 40, width: 70, height: 30},
        mode,
      )
      expect(
        pointer(button === 0 ? 'click' : 'auxclick', canvas, 5, 60, button),
      ).toBe(false)
      expect(pointer('pointerdown', canvas, 80, 90, button)).toBe(true)
      expect(
        pointer(button === 0 ? 'click' : 'auxclick', canvas, 80, 90, button),
      ).toBe(true)
    } finally {
      dispose()
    }
  },
)

test('Escape aborts a drag and leaves the selection untouched', () => {
  const {canvas, select, onRectChange, dispose} = bindTestViewport()
  try {
    pointer('pointerover', canvas, 20, 60)
    key('KeyB')
    pointer('pointerdown', canvas, 20, 60)
    pointer('pointermove', canvas, 80, 90)
    key('Escape')
    pointer('pointerup', canvas, 80, 90)
    expect(pointer('click', canvas, 80, 90)).toBe(false)
    expect(onRectChange).toHaveBeenLastCalledWith(null)
    expect(select).not.toHaveBeenCalled()
  } finally {
    dispose()
  }
})

test('right-click cancels box selection without opening the context menu', () => {
  const {canvas, select, dispose} = bindTestViewport()
  try {
    pointer('pointerover', canvas, 20, 60)
    key('KeyB')
    expect(pointer('pointerdown', canvas, 20, 60, 2)).toBe(false)
    expect(pointer('contextmenu', canvas, 20, 60, 2)).toBe(false)
    expect(pointer('pointerdown', canvas, 20, 60)).toBe(true)
    expect(select).not.toHaveBeenCalled()
  } finally {
    dispose()
  }
})

test('B outside the viewport leaves ordinary clicks alone', () => {
  const {canvas, select, dispose} = bindTestViewport()
  try {
    pointer('pointerover', canvas, 20, 60)
    pointer('pointerover', document.body, 120, 60)
    key('KeyB')
    expect(pointer('pointerdown', canvas, 20, 60)).toBe(true)
    expect(select).not.toHaveBeenCalled()
  } finally {
    dispose()
  }
})

test('box selection and modal transforms cannot both own the same pointer', () => {
  let transforming = true
  const {canvas, select, dispose} = bindTestViewport(() => transforming)
  try {
    pointer('pointerover', canvas, 20, 60)
    key('KeyB')
    expect(pointer('pointerdown', canvas, 20, 60)).toBe(true)
    pointer('pointermove', canvas, 80, 90)
    pointer('pointerup', canvas, 80, 90)
    expect(select).not.toHaveBeenCalled()
    transforming = false
    key('KeyB')
    expect(
      window.dispatchEvent(
        new KeyboardEvent('keydown', {code: 'KeyR', cancelable: true}),
      ),
    ).toBe(false)
    key('Escape')
    expect(
      window.dispatchEvent(
        new KeyboardEvent('keydown', {code: 'KeyR', cancelable: true}),
      ),
    ).toBe(true)
  } finally {
    dispose()
  }
})
