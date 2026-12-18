import {sharedCapabilities, sharedModelingOperations} from './domainPipe'
import {layerFields, stripFields} from '../agent/pipe/animationBlend'
import type {SharedStatus} from './shared'

export type EditOperation = keyof typeof sharedCapabilities

// The argument names describe the positional Pipe grammar. Bounds, variants,
// referenced resources and driver conflicts are resolved by preflight.
const signatures: Record<EditOperation, string> = {
  position: 'x,y,z',
  rotate: 'xDegrees,yDegrees,zDegrees',
  scale: 'xPositive,yPositive,zPositive',
  material: 'hexColor; slot,metalness,roughness,opacity,transmission,ior',
  texture: 'field,registeredAssetIdOrEmpty; slot',
  boolean: 'toolUid,operation; linked',
  bevel: 'width',
  resize: 'modifierId,field,value',
  modeling: 'operationsJson',
  meshEdit: 'operationsJson; generation',
  applyModifiers: '',
  convertTopology: '',
  restoreTopology: '',
  joinMeshes: 'otherUidsJson',
  separateMesh: 'mode,uidPrefix,selectionJson?',
  fk: 'bone,quaternion',
  ik: 'control,position; mode,targets',
  blend_track: 'trackId; mode,' + layerFields.join(','),
  blend_strip: 'stripId; ' + stripFields.join(','),
  remove_strip: 'stripId',
  move_strip: 'stripId,trackId; start',
  action_create:
    'trackId,stripId,actionId,start,duration,channel,value,rotation?,scale?',
  action_move: 'channel,time,newTime; strip,scope',
  action_key:
    'channel,time,value,rotation?,scale?; strip,scope,keyId,interpolation,handles',
  action_delete: 'channel,time; strip,scope',
  root_motion: 'mode; strip',
  mesh: '; name,draw,profile',
  duplicate: 'newUid,newKey',
  name: 'name',
  delete: '',
  makeIndependent: '',
  parent: 'parentUidOrEmpty',
  path_create: 'characterPathId,pointsJson',
  path: 'fieldOrCommand,parameters...',
  path_clip: 'clipId,payloadJson',
  camera: 'fieldOrCommand,parameters...',
}

export function editCapability(operation: EditOperation) {
  if (!Object.hasOwn(sharedCapabilities, operation))
    throw new Error('Unknown operation')
  const [args, options = ''] = signatures[operation].split('; ')
  const concurrency = sharedCapabilities[operation]
  const runtime: keyof SharedStatus['access'] | undefined =
    sharedModelingOperations.has(operation)
      ? 'modeling'
      : operation === 'ik'
        ? 'ik'
        : operation === 'texture'
          ? 'textures'
          : undefined
  return {
    operation,
    args: args ? args.split(',') : [],
    options: options ? options.split(',') : [],
    target:
      operation === 'mesh' || operation === 'path_create'
        ? 'newUid'
        : operation === 'path' || operation === 'camera'
          ? operation
          : 'object',
    runtime,
    runtimeByOption:
      operation === 'mesh'
        ? {draw: 'modeling', profile: 'modeling'}
        : undefined,
    concurrency,
    permission: concurrency === 'scene' ? 'scene' : 'resources',
    history:
      concurrency === 'parallel' || operation === 'texture'
        ? 'conditional'
        : 'boundary',
    entries: ['agent', 'pipe', 'headless', 'editBus', 'http'],
    preflight: {
      reads: 'scope.reads',
      writes: 'scope.writes',
      sceneExclusive: 'scope.exclusive',
      history: 'reversible',
      failure: [
        'INVALID',
        'DENIED',
        'LOCKED',
        'CONFLICT',
        'OFFLINE',
        'EXPIRED',
        'DISABLED',
        'UNKNOWN',
        'BOUNDARY',
      ],
    },
  } as const
}

export function describeEdits() {
  return (Object.keys(sharedCapabilities) as EditOperation[]).map(
    editCapability,
  )
}
