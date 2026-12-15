import {Color, Group, Matrix4, PerspectiveCamera, Vector3} from 'three'
import {createPathArrows} from './pathArrows'
import {buildCurve, directionArrowMatrices} from './pathModel'

describe('路径方向标记', () => {
  const setup = () => {
    const arrows = createPathArrows(new Color(0xffcc33))
    const root = new Group()
    root.add(arrows.line)
    root.updateMatrixWorld()
    const camera = new PerspectiveCamera(60, 2, 0.1, 100)
    camera.position.z = 10
    camera.updateMatrixWorld()
    const screen = (p: Vector3) =>
      p
        .applyMatrix4(root.matrixWorld)
        .project(camera)
        .multiply(new Vector3(600, 300, 0))
    const read = (i: number) =>
      screen(
        new Vector3().fromBufferAttribute(
          arrows.line.geometry.getAttribute('position'),
          i,
        ),
      )
    return {arrows, root, camera, screen, read}
  }

  it.each([1, -1])(
    '斜视非等比缩放的路径，箭头指向行进方向并保持尺寸，方向 %i',
    (sign) => {
      const {arrows, root, camera, screen, read} = setup()
      root.rotation.set(0.3, 0.5, -0.2)
      root.scale.set(1.6, 0.5, 2)
      root.position.set(1, 0.5, -1)
      root.updateMatrixWorld()
      const start = new Vector3(-0.5 * sign, 0, 0)
      const end = new Vector3(0.5 * sign, 0, 0)
      const curve = buildCurve([
        {key: 'P1', position: start},
        {key: 'P2', position: end},
      ])
      const anchors = directionArrowMatrices(curve, 64)
      const direction = screen(end).sub(screen(start)).normalize()
      for (const zoom of [0.25, 1, 4]) {
        camera.zoom = zoom
        camera.updateProjectionMatrix()
        arrows.update(anchors, [], camera, 1200, 600)
        expect(arrows.line.geometry.drawRange.count).toBe(4)
        const [a, tip, joint, b] = [read(0), read(1), read(2), read(3)]
        expect(tip).toEqual(joint)
        expect(tip.distanceTo(screen(new Vector3()))).toBeCloseTo(0, 3)
        expect(a.distanceTo(b)).toBeCloseTo(8, 3)
        const axis = tip.sub(a.lerp(b, 0.5))
        expect(axis.length()).toBeCloseTo(6, 3)
        expect(axis.normalize().dot(direction)).toBeCloseTo(1, 4)
      }
    },
  )

  it('缩远时减少密集标记，避开控制点和相机后方', () => {
    const {arrows, camera} = setup()
    const anchors = [0, 1, 2].map((x) => new Matrix4().makeTranslation(x, 0, 0))
    const point = new Group()
    const count = () => {
      arrows.update(anchors, [point], camera, 1200, 600)
      return arrows.line.geometry.drawRange.count / 4
    }
    expect(count()).toBe(2)
    camera.zoom = 0.5
    camera.updateProjectionMatrix()
    expect(count()).toBe(1)
    camera.position.z = -10
    camera.updateMatrixWorld()
    expect(count()).toBe(0)
  })
})
