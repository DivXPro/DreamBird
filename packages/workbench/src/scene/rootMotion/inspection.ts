import {stripEndMs} from '../animationStrips/model'
import type {AnimationStrip} from '../animationStrips/model'
import type {RootAnalysis} from './analyze'
import type {CharacterPathEvaluation} from '../characterPaths'
import {effectiveSync, speedMismatch} from './matching'
import type {placementAuthority} from '../placementTransform'

import type {RootMotionSettings} from './types'
import type {RootMotionInfo} from './registry'

export const controlSources = [
  'placement',
  'keyframe',
  'object',
  'root',
  'bone',
  'path',
  'locked',
] as const
export type ControlSource = (typeof controlSources)[number]
export const diagnosticCodes = [
  'LOADING',
  'ASSET_UNAVAILABLE',
  'ROOT_UNRESOLVED',
  'NO_STRIDE',
  'PATH_MISSING',
  'SPEED_MISMATCH',
  'PATH_CONFLICT',
  'LEGS_UNRESOLVED',
  'GROUND_MISSED',
] as const
export type DiagnosticCode = (typeof diagnosticCodes)[number]
export type RootMotionDiagnostic = {
  code: DiagnosticCode
  severity: 'info' | 'warning' | 'error'
  objectId: string
  stripId: string
  startMs: number
  endMs: number
  action:
    | 'wait'
    | 'checkAsset'
    | 'chooseRoot'
    | 'useManual'
    | 'bindPath'
    | 'matchDistance'
    | 'useAuto'
    | 'checkRig'
    | 'checkGround'
  params: {name: string}
}
export type RootMotionInspection = {
  objectId: string
  stripId: string
  timeMs: number
  active: boolean
  status: 'ready' | 'loading' | 'unavailable'
  settings: RootMotionSettings
  analysis?: RootMotionInfo
  boneNames: string[]
  hasPath: boolean
  pathInfluence: number
  controls: {
    x: ControlSource[]
    y: ControlSource[]
    z: ControlSource[]
    yaw: ControlSource[]
  }
  synchronization: 'manual' | 'speed' | 'distance'
  diagnostics: RootMotionDiagnostic[]
}

const remedies: Record<DiagnosticCode, RootMotionDiagnostic['action']> = {
  LOADING: 'wait',
  ASSET_UNAVAILABLE: 'checkAsset',
  ROOT_UNRESOLVED: 'chooseRoot',
  NO_STRIDE: 'useManual',
  PATH_MISSING: 'bindPath',
  SPEED_MISMATCH: 'matchDistance',
  PATH_CONFLICT: 'useAuto',
  LEGS_UNRESOLVED: 'checkRig',
  GROUND_MISSED: 'checkGround',
}

export function inspectionBase(
  objectId: string,
  strip: AnimationStrip,
  timeMs: number,
): RootMotionInspection {
  const settings: RootMotionSettings = strip.rootMotion
    ? {...strip.rootMotion}
    : {mode: 'original'}
  if (settings.footPlacement)
    settings.footPlacement = {...settings.footPlacement}
  return {
    objectId,
    stripId: strip.id,
    timeMs,
    settings,
    active: timeMs >= strip.startMs && timeMs < stripEndMs(strip),
    status: 'loading',
    hasPath: false,
    pathInfluence: 0,
    boneNames: [],
    controls: {
      x: ['placement'],
      y: ['placement'],
      z: ['placement'],
      yaw: ['placement'],
    },
    synchronization: 'manual',
    diagnostics: [],
  }
}

export function diagnostic(
  code: DiagnosticCode,
  objectId: string,
  strip: AnimationStrip,
  name: string,
): RootMotionDiagnostic {
  return {
    code,
    objectId,
    stripId: strip.id,
    startMs: strip.startMs,
    endMs: stripEndMs(strip),
    params: {name},
    severity:
      code === 'LOADING'
        ? 'info'
        : code === 'ASSET_UNAVAILABLE'
          ? 'error'
          : 'warning',
    action: remedies[code],
  }
}

type DiagnosticInput = {
  strip: AnimationStrip
  status: 'ready' | 'error' | 'loading'
  analysis?: RootAnalysis
  path?: CharacterPathEvaluation
  scale: number
  hasTravel: boolean
  hasLegs: boolean
  missedGround?: boolean
  overlaps: boolean
  hasPath: boolean
}

// The same rules serve a point-in-time inspection and a timeline interval.
export function diagnosticCodesFor({
  strip,
  status,
  analysis,
  path,
  scale,
  hasTravel,
  hasLegs,
  missedGround,
  overlaps,
  hasPath,
}: DiagnosticInput) {
  const codes: DiagnosticCode[] = []
  const settings = strip.rootMotion
  const enabled = settings && settings.mode !== 'original'
  if (status !== 'ready')
    return [
      status === 'error' ? 'ASSET_UNAVAILABLE' : 'LOADING',
    ] as DiagnosticCode[]
  if (enabled && !analysis) codes.push('ROOT_UNRESOLVED')
  if (
    overlaps &&
    hasTravel &&
    (!enabled || settings.horizontal === 'preserve' || !analysis)
  )
    codes.push('PATH_CONFLICT')
  if (!enabled || !analysis) return codes
  const sync = settings.synchronization ?? 'manual'
  if (
    (sync !== 'manual' && !hasPath) ||
    (overlaps && path?.status === 'missing')
  )
    codes.push('PATH_MISSING')
  if (
    sync !== 'manual' &&
    (!(analysis.distance > 0 && analysis.speed > 0) || !(scale > 0))
  )
    codes.push('NO_STRIDE')
  if (
    overlaps &&
    settings.horizontal !== 'preserve' &&
    effectiveSync(strip, analysis, path, scale) === 'manual' &&
    speedMismatch(analysis, path, scale, strip)
  )
    codes.push('SPEED_MISMATCH')
  const feet = settings.footPlacement
  if (feet && feet.mode !== 'off' && feet.strength !== 0) {
    if (!hasLegs) codes.push('LEGS_UNRESOLVED')
    else if (feet.surface === 'scene' && missedGround)
      codes.push('GROUND_MISSED')
  }
  return codes
}

export function inspectControls(
  authority: ReturnType<typeof placementAuthority>,
  influence: number,
  settings: RootMotionSettings,
  analysis: RootAnalysis | undefined,
  active: boolean,
): RootMotionInspection['controls'] {
  const original = settings.mode === 'original' || !analysis
  const axis = (key: 'x' | 'z' | 'y' | 'yaw'): ControlSource[] => {
    const yaw = key === 'yaw'
    const object = yaw ? authority.objectYaw : authority.objectPosition
    const path = yaw ? authority.pathYaw : authority.active
    const animated =
      active && (yaw ? analysis?.hasRotation : analysis?.hasPosition)
    const setting = yaw
      ? analysis?.extractsYaw
        ? 'extract'
        : 'preserve'
      : key === 'y'
        ? settings.vertical ?? 'preserve'
        : analysis?.resolvedHorizontal
    const preserve = original || setting === 'preserve'
    const locked =
      animated &&
      !preserve &&
      (settings.mode === 'inPlace' || setting === 'lock')
    const result: ControlSource[] = []
    if (!path || influence < 1) {
      if (object) result.push('object')
      else if (authority[key]) result.push('keyframe')
      else if (locked) result.push('locked')
      else if (animated && !preserve) result.push('root')
      else if (!animated) result.push('placement')
    }
    if (path) result.push('path')
    // An unextracted bone still moves relative to a fully path-driven actor.
    if (animated && preserve) result.push('bone')
    return result
  }
  return {x: axis('x'), y: axis('y'), z: axis('z'), yaw: axis('yaw')}
}
