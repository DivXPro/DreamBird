import {
  BoxGeometry,
  Group,
  Mesh,
  Vector3,
  Ray,
  DoubleSide,
  Raycaster,
  MeshBasicMaterial,
  Triangle,
} from 'three'
import {
  createSpatialSnapshot,
  createSpatialIndex,
  createSpatialQuery,
  createGeometryCache,
} from '../index'

test.each([1e-5, 1, 1e5])(
  '父链剪切、镜像、顶点移动后的独立世界三角形对照 %g',
  (scale) => {
    let state = 0x260219
    const random = () =>
      (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296
    const root = new Group(),
      g = new BoxGeometry(2, 2, 2, 4, 4, 4)
    const m = new Mesh(g, new MeshBasicMaterial({side: DoubleSide}))
    root.add(m)
    root.position.set(2, -3, 1).multiplyScalar(scale)
    root.scale.set(-2 * scale, 0.75 * scale, scale)
    root.rotation.set(0.7, 0.15, -0.2)
    m.rotation.set(0.35, -0.71, 0.42)
    m.scale.set(1, 0.53, 1.6)
    root.updateMatrixWorld(true)
    const cache = createGeometryCache()
    const initial = createSpatialSnapshot(root, {cache})
    void initial.objects[0].bvh
    for (let step = 0; step < 4; step++) {
      const p = g.attributes.position
      const vertex = Math.floor(random() * p.count)
      p.setY(vertex, p.getY(vertex) + 0.4)
      p.needsUpdate = true
      const index = createSpatialIndex(createSpatialSnapshot(root, {cache}))
      const q = createSpatialQuery(index)
      const at = (i: number) =>
        new Vector3()
          .fromBufferAttribute(p, g.index!.getX(i))
          .applyMatrix4(m.matrixWorld)
      const triangles = Array.from(
        {length: g.index!.count / 3},
        (_, i) => new Triangle(at(i * 3), at(i * 3 + 1), at(i * 3 + 2)),
      )
      for (let i = 0; i < 12; i++) {
        const direction = new Vector3(
          random() - 0.5,
          random() - 0.5,
          random() - 0.5,
        ).normalize()
        const origin = root.position
          .clone()
          .addScaledVector(direction, -8 * scale)
        const hit = q.raycast(new Ray(origin, direction))!
        const reference = new Raycaster(origin, direction).intersectObject(m)[0]
        expect(hit.distance / scale).toBeCloseTo(reference.distance / scale, 8)
        const distance = Math.min(
          ...triangles.map((t) =>
            t.closestPointToPoint(origin, new Vector3()).distanceTo(origin),
          ),
        )
        expect(q.distanceToSurface(m.uuid, origin) / scale).toBeCloseTo(
          distance / scale,
          8,
        )
      }
      index.dispose()
    }
    expect(cache.stats().refits).toBe(4)
    cache.dispose()
  },
)
