import type {Object3D} from 'three'

type AxisChange = {
  value: string | null
  target: {plane?: Object3D & {axis: string | null}}
}

export function alignUniformScalePlane({value, target}: AxisChange) {
  const plane = target.plane
  if (!plane || !value || !/^XYZ[XYZ]$/.test(value)) return
  // three-stdlib 缩放轴端的拾取名称没有对应的拖动平面，默认沿用上一轴。
  plane.axis = 'XYZ'
  plane.updateMatrixWorld()
}
