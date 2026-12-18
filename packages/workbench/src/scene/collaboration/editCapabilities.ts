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
  anchor_create: 'position',
  anchor_delete: '',
  place_model: 'registeredModelId,position; name',
  tree_layout: 'orderOrHidden,objectKeys',
  sequence_length: 'seconds',
  collection:
    'createOrRenameOrDeleteOrMoveOrRemoveOrReplace,nameOrMemberUids?,memberUids?; index',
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
  pose_preset: 'bonesJsonOrEmpty; replace',
  fk: 'bone,quaternion',
  ik: 'control,position; mode,targets',
  blend_track: 'trackId; mode,' + layerFields.join(','),
  blend_strip: 'stripId; ' + stripFields.join(','),
  bake_animation: 'sampledLayersJson',
  remove_strip: 'stripId',
  insert_strip: 'trackId,stripId,animationId,startMs,sourceOutMs,repeat',
  pack_transform: 'stripId,propertyOrAxisOrStar',
  unpack_transform: 'stripId,allowBake',
  add_bone_track: 'trackId',
  remove_bone_track: 'trackId',
  align_strips: 'fromId,toId,blendMs,phaseMs,offsetXYZYaw',
  move_strip: 'stripId,trackId; start,source_in,source_out,repeat,curve',
  action_create:
    'trackId,stripId,actionId,start,duration,channel,value,rotation?,scale?',
  action_move: 'channel,time,newTime; strip,scope',
  action_key:
    'channel,time,value,rotation?,scale?; strip,scope,keyId,replaces,interpolation,handles',
  action_delete: 'channel,time; strip,scope',
  root_motion: 'mode; strip,settings',
  mesh: '; name,draw,profile',
  paste_object: 'sourceUid',
  duplicate: 'newUid,newKey',
  name: 'name',
  delete: '',
  makeIndependent: '',
  parent: 'parentUidOrEmpty',
  camera_create: 'position?,rotationRadians?',
  camera_delete: '',
  path_delete: '',
  path_create: 'characterPathId,pointsJson',
  transform_key:
    'keyOrAdd_keyOrCurveOrMove_keyOrDelete_keyOrPaste_key,axisPath,keyId,time?,value?,type?,handles?,connectedRight?',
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
    sharedModelingOperations.has(operation) || operation === 'paste_object'
      ? 'modeling'
      : operation === 'insert_strip' ||
          operation === 'add_bone_track' ||
          operation === 'remove_bone_track'
        ? 'animations'
        : operation === 'place_model'
          ? 'models'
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
      operation === 'sequence_length' || operation === 'tree_layout'
        ? 'scene'
        : operation === 'collection'
          ? 'collection'
          : operation === 'place_model' ||
              operation === 'mesh' ||
              operation === 'path_create' ||
              operation === 'anchor_create' ||
              operation === 'camera_create'
            ? 'newUid'
            : operation === 'anchor' || operation === 'anchor_delete'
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
      operation === 'collection' ||
      operation === 'pose_preset' ||
      operation === 'tree_layout' ||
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
