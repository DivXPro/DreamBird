import {
  BufferGeometry,
  Group,
  Line,
  LineSegments,
  Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  Raycaster,
  Vector2,
  Vector3,
} from 'three'
import {FRUSTUM_GROUP, screenLineRaycast, viewportHits} from './viewportPicking'

const canvas = {clientWidth: 800, clientHeight: 400}

function pick(
  line: Line,
  camera: PerspectiveCamera | OrthographicCamera,
  y = 0,
) {
  camera.updateMatrixWorld()
  line.updateWorldMatrix(true, false)
  const raycaster = new Raycaster()
  raycaster.setFromCamera(new Vector2(0, (2 * y) / canvas.clientHeight), camera)
  return raycaster.intersectObject(line)
}

test.each([2, 80])('line tolerance is in CSS pixels at depth %s', (depth) => {
  const path = new Line(
    new BufferGeometry().setFromPoints([
      new Vector3(-1, 0, 0),
      new Vector3(1, 0, 0),
    ]),
  )
  path.raycast = screenLineRaycast(canvas, 6)
  const parent = new Group()
  parent.add(path)
  parent.position.z = -depth
  parent.scale.set(2, 0.03, 8)
  for (const camera of [
    new PerspectiveCamera(60, 2, 0.1, 100),
    new OrthographicCamera(-2, 2, 1, -1, 0.1, 100),
  ]) {
    expect(pick(path, camera, 5)).toHaveLength(1)
    expect(pick(path, camera, 7)).toHaveLength(0)
  }
})

test('frustum segments do not bridge gaps, include unused vertices or hit behind the viewer', () => {
  const camera = new PerspectiveCamera(60, 2, 0.1, 100)
  const line = new LineSegments(
    new BufferGeometry().setFromPoints([
      new Vector3(-1, 0, -2),
      new Vector3(-0.5, 0, -2),
      new Vector3(0.5, 0, -2),
      new Vector3(1, 0, -2),
      new Vector3(-1, 0, 1),
      new Vector3(1, 0, 1),
      new Vector3(-1, 0, -2),
      new Vector3(1, 0, -2),
    ]),
  )
  line.raycast = screenLineRaycast(canvas, 4, true)
  line.geometry.setDrawRange(0, 6)
  expect(pick(line, camera)).toHaveLength(0)
  line.geometry.setDrawRange(6, 2)
  expect(pick(line, camera)).toHaveLength(1)
  line.visible = false
  expect(pick(line, camera)).toHaveLength(0)
})

test('a segment crossing the near plane only hits its visible portion', () => {
  const camera = new PerspectiveCamera(60, 2, 0.1, 100)
  const path = new Line(
    new BufferGeometry().setFromPoints([
      new Vector3(-1, 0, 1),
      new Vector3(1, 0, -3),
    ]),
  )
  path.raycast = screenLineRaycast(canvas, 6)
  expect(pick(path, camera)[0].distance).toBeCloseTo(1)
})

test('visible paths compete by pixel distance up to the first solid, camera helpers come last', () => {
  const hit = (distance: number, pixelDistance?: number) => ({
    object: new Mesh(),
    distance,
    pixelDistance,
    point: new Vector3(),
  })
  const camera = hit(1)
  const frustum = new Group()
  frustum.name = FRUSTUM_GROUP
  frustum.add(camera.object)
  const hidden = hit(2)
  const root = new Group()
  root.add(hidden.object)
  root.visible = false
  const near = hit(3, 5)
  const closest = hit(4, 1)
  const model = hit(5)
  const behind = hit(6, 0)
  const hits = viewportHits([camera, hidden, near, closest, model, behind])
  expect(hits.map((h) => h.distance)).toEqual([4, 3, 5, 6, 1])
  expect(viewportHits([camera, hidden, model])[0]).toBe(model)
  expect(viewportHits([camera, hidden])[0]).toBe(camera)
})
