import {Euler, Vector3} from 'three'
import type {Call} from '../agent/pipe/parser'
import {
  sampleShotCameraPath,
  resolveShotCameraPathOrientation,
  type ShotCameraPathValues,
} from '../followPath'
import type {SharedDomainContext} from './domainTexture'
import {anchorWorld} from './domainAnchor'
import {pathSample} from './domainPath'
import {ensure} from './domainPipe'
import {fields, type SceneIndex} from './domainScene'

function position(value: unknown, defaults: {x: number; y: number; z: number}) {
  const vector = value ?? {}
  ensure(
    fields(vector) && Object.values(vector).every(Number.isFinite),
    '无效相机或锚点变换',
  )
  return {...defaults, ...vector}
}

export function editCamera(
  index: SceneIndex,
  key: string,
  op: Call,
  context?: SharedDomainContext,
) {
  const [field, value] = op.args as [string, string | number | boolean]
  const props = index.objects[key] ?? {}
  if (field !== 'pathKey' && field !== 'aimTarget')
    return {...props, [field]: value}
  ensure(!index.tracks[key], '无法静态重建动画摄像机绑定')
  const values = {
    ...props,
    position: position(props.position, {x: 8, y: 3, z: 8}),
    rotation: position(props.rotation, {x: 0, y: 0, z: 0}),
  } as ShotCameraPathValues & {position: {x: number; y: number; z: number}}
  const path = (pathKey: string) => {
    ensure(
      index.paths.has(pathKey) && !index.tracks[pathKey],
      '路径不存在或受动画驱动',
    )
    const pathProps = index.objects[pathKey] ?? {}
    const progress = Number(pathProps.progress ?? 0)
    ensure(progress >= 0 && progress <= 1, '无效路径进度')
    return sampleShotCameraPath(pathSample(pathProps), progress, {
      ...values,
      pathKey,
    })
  }
  const at = Number(op.args[2] ?? 0)
  ensure(at >= 0 && at <= (index.scene.sequence?.length ?? 0), '无效采样时间')
  const anchor = (target: string) => anchorWorld(index, target, context, at)
  if (field === 'pathKey') {
    if (value) path(String(value))
    if (!value && values.pathKey) {
      ensure(
        !props.aimTarget || !values.pathRoll,
        '须先清除路径翻滚才能定格瞄准机位',
      )
      const sample = path(values.pathKey)
      if (sample) {
        const {x, y, z} = sample.position
        const orientation = props.aimTarget
          ? undefined
          : resolveShotCameraPathOrientation(
              values,
              sample,
              sample.position,
              new Vector3(0, 1, 0),
              null,
            )
        const rotation = orientation
          ? new Euler().setFromQuaternion(orientation)
          : values.rotation
        return {
          ...props,
          pathKey: '',
          position: {x, y, z},
          rotation: rotation && {x: rotation.x, y: rotation.y, z: rotation.z},
        }
      }
    }
  } else {
    if (value) anchor(String(value))
    if (!value && props.aimTarget) {
      ensure(!values.pathKey, '须先解除运镜路径才能定格瞄准朝向')
      const sample = null
      const from = new Vector3().copy(values.position)
      const orientation = resolveShotCameraPathOrientation(
        values,
        sample,
        from,
        new Vector3(0, 1, 0),
        anchor(String(props.aimTarget)),
      )
      ensure(orientation, '无法重建摄像机朝向')
      const {x, y, z} = new Euler().setFromQuaternion(orientation)
      return {...props, aimTarget: '', rotation: {x, y, z}}
    }
  }
  return {...props, [field]: value}
}
