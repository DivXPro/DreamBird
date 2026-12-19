import type {PoseBones} from './poseMode/poseOverride'

export type GestureSide = 'left' | 'right'

/** Mixamo 系手指骨:…Hand+指名+节号(如 LeftHandThumb1);手腕(裸 …Hand)不匹配 */
const FINGER_BONE = /Hand(?:Thumb|Index|Middle|Ring|Pinky)\d+$/
const SIDE_TOKEN: Record<GestureSide, string> = {
  left: 'LeftHand',
  right: 'RightHand',
}

export function isFingerBoneName(name: string): boolean {
  return FINGER_BONE.test(name)
}

/** 手势条目判定:非空且每根骨都是手指骨(全身姿势含躯干骨,天然排除) */
export function isHandPoseEntry(entry: {bones?: PoseBones}): boolean {
  const keys = Object.keys(entry.bones ?? {})
  return keys.length > 0 && keys.every(isFingerBoneName)
}

/** 应用侧过滤:只留本侧手指骨(条目里另一侧的 rest 手指骨被裁掉) */
export function filterGestureBonesBySide(
  bones: PoseBones,
  side: GestureSide,
): PoseBones {
  const token = SIDE_TOKEN[side]
  return Object.fromEntries(
    Object.entries(bones).filter(([name]) => name.includes(token)),
  )
}

/** 条目名字侧:「· 左手/· 右手」后缀;无后缀 = 双手手势 */
export function gestureEntryNameSide(name: string): GestureSide | null {
  if (name.endsWith('· 左手') || name.endsWith('· Left Hand')) return 'left'
  if (name.endsWith('· 右手') || name.endsWith('· Right Hand')) return 'right'
  return null
}
