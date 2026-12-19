import {Group, PerspectiveCamera, Scene, Vector3} from 'three'
import {TransformControls} from 'three-stdlib'
import {alignUniformScalePlane} from './uniformScalePlane'

it.each(['XYZX', 'XYZY', 'XYZZ'])(
  '从 YZ 平面切换到 %s 后，视线另一侧的拖动仍可等比缩放',
  (axis) => {
    const camera = new PerspectiveCamera(50, 1, 0.1, 100)
    camera.position.z = 6
    const object = new Group()
    object.position.x = 1
    const controls = new TransformControls(camera, undefined)
    const scene = new Scene()
    scene.add(camera, object, controls)
    controls.attach(object)
    controls.setMode('scale')
    const input = controls as unknown as {
      axis: string
      addEventListener(
        type: 'axis-changed',
        fn: typeof alignUniformScalePlane,
      ): void
      pointerDown(pointer: {x: number; y: number; button: number}): void
      pointerMove(pointer: {x: number; y: number; button: number}): void
    }
    try {
      input.addEventListener('axis-changed', alignUniformScalePlane)
      input.axis = 'YZ'
      scene.updateMatrixWorld(true)
      input.axis = axis
      scene.updateMatrixWorld(true)
      input.pointerDown({x: -0.05, y: 0, button: 0})
      input.pointerMove({x: -0.2, y: 0, button: -1})
      expect(object.scale.x).toBeGreaterThan(1)
      expect(object.scale).toEqual(new Vector3().setScalar(object.scale.x))
      expect(object.position).toEqual(new Vector3(1, 0, 0))
    } finally {
      controls.dispose()
    }
  },
)
