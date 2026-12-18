import {sharedCapabilities, sharedModelingOperations} from './domainPipe'
import {layerFields, stripFields} from '../agent/pipe/animationBlend'
import type {SharedStatus} from './shared'

export type EditOperation = keyof typeof sharedCapabilities

// The argument names describe the positional Pipe grammar. Bounds, variants,
// referenced resources and driver conflicts are resolved by preflight.
const signatures: Record<EditOperation, string> = {
  position: 'x,y,z; inherit,axes',
  rotate: 'xDegrees,yDegrees,zDegrees; inherit,axes',
  scale: 'xPositive,yPositive,zPositive; inherit,axes',
  anchor: 'positionAxis,value',
  display_name: 'nameOrEmpty',
  material:
    'hexColor?; slot,emissive,metalness,roughness,opacity,transmission,ior,clear',
  texture: 'field,registeredAssetIdOrEmpty; slot,inherit',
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
  camera_create: '',
  camera_delete: '',
  path_delete: '',
  path_create: 'characterPathId,pointsJson',
  transform_key:
    'move_keyOrDelete_keyOrPaste_key,axisPath,keyId,time?,value?,type?,handles?,connectedRight?',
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
      operation === 'mesh' ||
      operation === 'path_create' ||
      operation === 'camera_create'
        ? 'newUid'
        : operation === 'anchor'
          ? 'anchor'
          : operation === 'path' || operation === 'path_delete'
            ? 'path'
            : operation === 'camera' || operation === 'camera_delete'
              ? 'camera'
              : 'object',
    runtime,
    runtimeByOption:
      operation === 'mesh'
        ? {draw: 'modeling', profile: 'modeling'}
        : undefined,
    concurrency,
    permission: concurrency === 'scene' ? 'scene' : 'resources',
    history:
      concurrency === 'parallel' ||
      operation === 'transform_key' ||
      operation === 'path' ||
      operation === 'camera' ||
      operation === 'display_name' ||
      operation === 'texture' ||
      operation === 'material'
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

// A declaration is an upper bound. Preflight resolves the actual target,
// option-dependent runtime, references and permissions on every request.
export function allowsEdit(
  {operation, runtime, permission}: ReturnType<typeof editCapability>,
  {access, canEdit}: Pick<SharedStatus, 'access' | 'canEdit'>,
) {
  if (!canEdit || (runtime && !access[runtime])) return false
  const {grant} = access
  return (
    !grant ||
    (grant.maxEdits > 0 &&
      grant.resources.length > 0 &&
      (permission !== 'scene' || grant.resources.includes('*')) &&
      (grant.operations.includes('*') || grant.operations.includes(operation)))
  )
}

export function availableEdits(
  status?: Pick<SharedStatus, 'access' | 'canEdit'>,
) {
  return status
    ? describeEdits().filter((entry) => allowsEdit(entry, status))
    : []
}
