// packages/workbench/src/scene/poseMode/poseInterpolate.ts
/**
 * 姿势属性的自定义插值器(spec §4),注入 t.string 的 opts.interpolate。
 * theatre 求值契约:(left, right, progression) => value,progression 已过
 * 贝塞尔手柄缓动。语义:
 *   两侧都解析出骨骼 → 逐骨骼 slerp/lerp,结果恒为 custom 快照——
 *     两帧之间的求值产物天然可被 applyPose 直接回放;
 *   任一侧为空/非法/库引用未解析 → 阶跃,原样返回 left(与 theatre 缺省
 *     leftInterpolate 行为一致,可预测)。
 * 性能:parse 按字符串值小容量 LRU;拖针/播放时帧值不变全部命中。
 */
import {mixPoseBones} from './mixPoseBones'
export {mixPoseBones}
import {resolvePoseBones} from './poseLibResolve'
import {parsePoseValue, serializeCustomPose} from './poseValue'
import type {PosePropValue} from './poseValue'

const PARSE_CACHE_LIMIT = 64
const parseCache = new Map<string, PosePropValue | null>()

function parseCached(json: string): PosePropValue | null {
  const hit = parseCache.get(json)
  if (hit !== undefined || parseCache.has(json)) return hit ?? null
  const v = parsePoseValue(json)
  if (parseCache.size >= PARSE_CACHE_LIMIT) {
    parseCache.delete(parseCache.keys().next().value!)
  }
  parseCache.set(json, v)
  return v
}

export function poseInterpolate(
  leftJson: string,
  rightJson: string,
  progression: number,
  resolveBones = resolvePoseBones,
): string {
  const lb = resolveBones(parseCached(leftJson))
  const rb = resolveBones(parseCached(rightJson))
  if (!lb || !rb) return leftJson
  return serializeCustomPose(mixPoseBones(lb, rb, progression))
}
