/* @jest-environment jsdom */
import {
  BoxGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  Scene,
} from 'three'
import {registerEditorOnly} from './editorOnly'
import {cursorPoint, snapPoint} from './viewportSnap'
import {readSettings, patchSettings} from './viewportSettings'
import {viewportMessages} from './i18nLocales/viewport'

function setup() {
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () =>
    ({left: 10, top: 20, width: 400, height: 400}) as DOMRect
  const scene = new Scene()
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0.1, 100)
  camera.position.z = 8
  const box = new Mesh(new BoxGeometry(2, 2, 2), new MeshBasicMaterial())
  scene.add(box)
  scene.updateMatrixWorld()
  return {camera, canvas, scene, box}
}

test('snap ignores occluded objects, non-rendering geometry and excluded subtrees', () => {
  const {camera, canvas, scene, box} = setup()
  const helper = new Group()
  helper.add(box.clone())
  helper.position.z = 4
  scene.add(helper)
  const back = box.clone()
  back.position.z = -3
  scene.add(back)
  scene.updateMatrixWorld()
  const unregister = registerEditorOnly(helper)
  try {
    expect(snapPoint(scene, camera, canvas, 210, 220, 'face')?.z).toBeCloseTo(1)
    expect(
      snapPoint(scene, camera, canvas, 210, 220, 'face', [box])?.z,
    ).toBeCloseTo(-2)
    box.visible = false
    back.layers.set(1)
    expect(snapPoint(scene, camera, canvas, 210, 220, 'face')).toBeUndefined()
  } finally {
    unregister()
  }
})
test('edge and vertex snap use screen tolerance and instance transforms', () => {
  const {camera, canvas, scene, box} = setup()
  scene.remove(box)
  const instances = new InstancedMesh(box.geometry, box.material, 1)
  instances.setMatrixAt(0, new Matrix4().makeTranslation(0.5, 0, -1))
  scene.add(instances)
  scene.updateMatrixWorld()
  expect(
    snapPoint(scene, camera, canvas, 165, 125, 'vertex')?.toArray(),
  ).toEqual([-0.5, 1, 0])
  expect(snapPoint(scene, camera, canvas, 165, 220, 'edge')?.x).toBeCloseTo(
    -0.5,
  )
  expect(snapPoint(scene, camera, canvas, 260, 220, 'vertex')).toBeUndefined()
})
test('cursor placement honors surface, grid inversion and empty-space view depth', () => {
  const {camera, canvas, scene, box} = setup()
  patchSettings(canvas, {cursor: [0, 0, 3], snap: true, step: 0.5})
  const point = (ctrlKey: boolean) =>
    cursorPoint(
      scene,
      camera,
      canvas,
      {clientX: 246, clientY: 220, ctrlKey},
      readSettings(canvas),
    )
  expect(point(false)?.toArray()).toEqual([0.5, 0, 1])
  expect(point(true)?.x).toBeCloseTo(0.36)
  scene.remove(box)
  expect(point(false)?.z).toBeCloseTo(3)
})
test('viewport settings are isolated, stable snapshots and reject invalid numeric patches', () => {
  const first = setup().canvas,
    second = setup().canvas
  const before = readSettings(first)
  patchSettings(first, {step: 0})
  patchSettings(first, {cursor: [0, NaN, 0]})
  expect(readSettings(first)).toBe(before)
  patchSettings(first, {orientation: 'local', pivot: 'cursor', step: 0.02})
  expect(readSettings(second)).toEqual(before)
  expect(readSettings(first).orientation).toBe('local')
})
test('settings and operation status translations are complete', () => {
  expect(Object.keys(viewportMessages)).toHaveLength(9)
  for (const values of Object.values(viewportMessages)) {
    expect(Object.keys(values)).toEqual(Object.keys(viewportMessages.en))
    for (const value of Object.values(values)) expect(value).toBeTruthy()
  }
})
