import {Quaternion, Vector3} from 'three'
import type {PoseBones} from './poseOverride'

// PoseEntry 骨骼字段可缺省,插值缺侧补单位旋转/零位移
const IDENTITY_ROT: [number, number, number, number] = [0, 0, 0, 1]
const ZERO_POS: [number, number, number] = [0, 0, 0]

export function mixPoseBones(a: PoseBones, b: PoseBones, t: number): PoseBones {
  // 端点短路(跳过逐骨骼数学):共享骨骼取端点侧,只在一侧有的骨骼仍要
  // 保留——否则 t=0 时右帧独有骨骼会凭空消失
  if (t === 0) return {...b, ...a}
  if (t === 1) return {...a, ...b}
  const out: PoseBones = {}
  const qa = new Quaternion()
  const qb = new Quaternion()
  const va = new Vector3()
  const vb = new Vector3()
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const ba = a[name]
    const bb = b[name]
    // 只在一侧有的骨骼全程取有数据侧(不淡入淡出,避免半姿势)
    if (ba && !bb) {
      out[name] = ba
      continue
    }
    if (!ba && bb) {
      out[name] = bb
      continue
    }
    // 类型上 rotation/position 均可缺省(见 PoseEntry),缺失按单位旋转/零位移补
    qa.fromArray(ba!.rotation ?? IDENTITY_ROT)
    qb.fromArray(bb!.rotation ?? IDENTITY_ROT)
    qa.slerp(qb, t)
    va.fromArray(ba!.position ?? ZERO_POS)
    vb.fromArray(bb!.position ?? ZERO_POS)
    va.lerp(vb, t)
    out[name] = {
      rotation: [qa.x, qa.y, qa.z, qa.w],
      position: [va.x, va.y, va.z],
    }
  }
  return out
}
