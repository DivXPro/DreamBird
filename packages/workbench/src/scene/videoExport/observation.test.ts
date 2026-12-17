import type { WebGLRenderer} from 'three';
import {Box3, Mesh, BoxGeometry, Scene, Vector3} from 'three'
import {
  orthographic,
  chooseViews,
  observationLayout,
  renderObservation,
} from './observation'
import {observationRoots} from './observationRoots'
import {validateCaptureFrameArgs} from './previsTypes'

test('observation is exclusive of project and temporary cameras', () => {
  const parse = (camera: object) =>
    validateCaptureFrameArgs({camera, timeMs: 0})
  for (const observe of [
    'scene',
    'structure',
    'interior',
    'elevations',
    'floorplan',
    'object model:Models / Desk',
    'focus model:Y',
    'angle -130 25 model:X',
  ]) {
    expect(parse({observe}).camera).toEqual({observe})
  }
  for (const observe of ['', 'angle 0 95 model:X', 'object camera:x', 'focus'])
    expect(() => parse({observe})).toThrow()
  expect(() => parse({observe: 'scene', key: 'Main'})).toThrow()
})

test('a thin object fits every projection and greedy views add missing IDs first', () => {
  const box = new Box3(new Vector3(-10, -1, 0), new Vector3(5, 1, 0.001))
  const views = [0, 1, 2].map((i) =>
    orthographic(box, new Vector3(i, 1, 0).normalize(), 1.4, String(i)),
  )
  for (const view of views) {
    const projected = box
      .clone()
      .applyMatrix4(view.camera.matrixWorldInverse)
      .applyMatrix4(view.camera.projectionMatrix)
    expect(projected.min.toArray().every((n) => n >= -1)).toBe(true)
    expect(projected.max.toArray().every((n) => n <= 1)).toBe(true)
  }
  views[0].hits.set(1, 120)
  views[1].hits.set(1, 600)
  views[2].hits.set(2, 30)
  expect(chooseViews(views, [views[0]], 2)).toEqual([views[0], views[2]])
})

test('a missing target fails closed and restores visibility and background', () => {
  const scene = new Scene(),
    mesh = new Mesh(new BoxGeometry())
  scene.add(mesh)
  observationRoots.set(mesh, 'model:Desk')
  mesh.userData.observationId = 'model:Fake'
  expect(() =>
    renderObservation(scene, {} as WebGLRenderer, 'object model:Fake'),
  ).toThrow('Observation target unavailable')
  expect(scene.background).toBeNull()
  expect(mesh.visible).toBe(true)
})
test('all sheet layouts cover every pixel once at each quality', () => {
  for (const quality of ['draft', 'standard', 'high'] as const) {
    const side = {draft: 256, standard: 512, high: 768}[quality]
    for (let count = 1; count <= 9; count++) {
      const {width, height, tiles} = observationLayout(count, quality)
      const slots = new Set<string>()
      expect(tiles).toHaveLength(count)
      for (const {x, y, w, h} of tiles) {
        expect(h).toBe(side)
        expect(x + w).toBeLessThanOrEqual(width)
        expect(y + h).toBeLessThanOrEqual(height)
        for (let dx = 0; dx < w; dx += side) slots.add([x + dx, y].join(','))
      }
      expect(slots.size * side * side).toBe(width * height)
    }
  }
  expect(observationLayout(4)).toMatchObject({width: 1024, height: 1024})
  expect(observationLayout(8)).toMatchObject({width: 2048, height: 1024})
  expect(observationLayout(9, 'high')).toMatchObject({
    width: 2304,
    height: 2304,
  })
})
test('quality only applies to observations', () => {
  const args = {camera: {observe: 'scene'}, timeMs: 0, quality: 'high'}
  expect(validateCaptureFrameArgs(args).quality).toBe('high')
  expect(() => validateCaptureFrameArgs({...args, quality: 'max'})).toThrow()
  expect(() =>
    validateCaptureFrameArgs({...args, camera: {key: 'Main'}}),
  ).toThrow()
})
