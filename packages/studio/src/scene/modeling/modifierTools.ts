import {patternKinds} from './document'
import {primitiveKinds} from './primitiveModel'
import {deformTools, solidTools} from './viewportControls'

export const surfaceTools = [
  'subsurf',
  'decimate',
  'remesh',
  'unwrap',
  'smooth',
  'flat',
  'mat',
  'vcolor',
] as const

export function operationGroup(op: string) {
  // A structured mat operation includes a named selector. Keep that selector
  // in the recipe editor. Interactive painting instead edits a facePaint step.
  if (op !== 'mat' && surfaceTools.some((name) => name === op)) return 'surface'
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
  'duplicateFaces',
  'move',
  'rotate',
  'scale',
  'planeCut',
  'boolean',
]
