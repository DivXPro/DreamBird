import {patternKinds} from './document'
import {primitiveKinds} from './primitiveModel'
import {deformTools, solidTools} from './viewportControls'

export function operationGroup(op: string) {
  if (deformTools.includes(op)) return 'deform'
  if (['extrude2d', 'loft', 'sweep'].includes(op)) return 'profile'
  if (solidTools.includes(op) || primitiveKinds.some((k) => k === op))
    return 'modify'
  return undefined
}

export const quickKinds: string[] = [
  ...patternKinds,
  'edgeBevel',
  'bevelEdges',
  'loopCut',
  'faceDetail',
  'shell',
  'fillet',
  'move',
  'rotate',
  'scale',
  'planeCut',
  'boolean',
]
