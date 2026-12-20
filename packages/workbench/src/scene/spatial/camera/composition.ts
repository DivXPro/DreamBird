import {Ray, Vector2, Vector3} from 'three'
import type {SpatialIndex, SpatialObject} from '../types'
import {
  positionOnScreen,
  projectedBounds,
  raySegment,
  requireInput,
  screenRect,
} from './projection'
import type {CameraView} from './projection'
import {landmarkOccluder} from './visibility'

export type FramingOptions = {
  safeMargin?: number
  front?: Readonly<Record<string, Vector3>>
}

const boneNames = {
  head: ['head', 'skull'],
  headTop: ['headtopend', 'headtop', 'headend', 'skullend'],
  leftEye: ['lefteye', 'eyel', 'lkeye'],
  rightEye: ['righteye', 'eyer', 'rteye'],
  leftShoulder: [
    'leftshoulder',
    'leftclavicle',
    'claviclel',
    'leftupperarm',
    'upperarml',
  ],
  rightShoulder: [
    'rightshoulder',
    'rightclavicle',
    'clavicler',
    'rightupperarm',
    'upperarmr',
  ],
  body: ['hips', 'pelvis', 'spine', 'chest', 'spine1'],
  leftFoot: ['lefttoeend', 'lefttoebase', 'leftfoot', 'footl', 'leftankle'],
  rightFoot: [
    'righttoeend',
    'righttoebase',
    'rightfoot',
    'footr',
    'rightankle',
  ],
} as const

type LandmarkName = keyof typeof boneNames

const midpoint = (a: Vector3, b: Vector3) => a.clone().lerp(b, 0.5)

function character(
  view: CameraView,
  object: SpatialObject,
  index: SpatialIndex,
  forward: Vector3 | undefined,
  margin: number,
  groupCenter: Vector2 | null,
  groupDepth: number,
) {
  const bones = new Map(
    [...object.bones].map(([name, point]) => [
      name
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .replace(/^(mixamorig|bip0*1|bip|armature)/, ''),
      point,
    ]),
  )
  const find = (name: LandmarkName) => {
    for (const alias of boneNames[name]) {
      const bone = bones.get(alias)
      if (bone) return bone
    }
    return undefined
  }
  const head = find('head')
  const leftEye = find('leftEye')
  const rightEye = find('rightEye')
  const eye =
    leftEye && rightEye ? midpoint(leftEye, rightEye) : leftEye ?? rightEye
  const leftShoulder = find('leftShoulder')
  const rightShoulder = find('rightShoulder')
  const body = find('body')
  const leftFoot = find('leftFoot')
  const rightFoot = find('rightFoot')
  const center = object.bounds.getCenter(new Vector3())
  const headTopBone = find('headTop')
  const headTop =
    headTopBone ??
    new Vector3(head?.x ?? center.x, object.bounds.max.y, head?.z ?? center.z)
  const footLevel = new Vector3(center.x, object.bounds.min.y, center.z)

  const landmark = (
    world: Vector3 | undefined,
    source: 'bone' | 'bounds' | 'inferred' = 'bone',
  ) =>
    world
      ? {world: world.clone(), source, ...positionOnScreen(view, world)}
      : null
  const landmarks = {
    head: landmark(head),
    headTop: landmark(headTop, headTopBone ? 'bone' : 'bounds'),
    leftEye: landmark(leftEye),
    rightEye: landmark(rightEye),
    eyes: landmark(eye, leftEye && rightEye ? 'inferred' : 'bone'),
    leftShoulder: landmark(leftShoulder),
    rightShoulder: landmark(rightShoulder),
    body: landmark(body),
    leftFoot: landmark(leftFoot),
    rightFoot: landmark(rightFoot),
    footLevel: landmark(footLevel, 'bounds'),
  }
  requireInput(
    !forward ||
      (forward.lengthSq() > 0 && forward.toArray().every(Number.isFinite)),
    `主体朝向无效 ${object.id}`,
  )
  const eyeDirection = eye && head ? eye.clone().sub(head).setY(0) : undefined
  const faceForward =
    forward ??
    (eyeDirection && eyeDirection.lengthSq() > 1e-8 ? eyeDirection : undefined)
  const facePosition = eye ?? head
  const viewDirection =
    view.perspective && facePosition
      ? view.position.clone().sub(facePosition).normalize()
      : new Vector3(0, 0, 1).applyQuaternion(view.orientation)
  const facing = faceForward
    ? faceForward.clone().normalize().dot(viewDirection)
    : null
  const face = facePosition ? positionOnScreen(view, facePosition) : null
  const occluder = (() => {
    if (!face?.inFrustum || !face.ndc || !facePosition) return null
    const near = new Vector3()
    const far = new Vector3()
    raySegment(view, new Vector2(face.ndc.x, face.ndc.y), near, far)
    return landmarkOccluder(
      index,
      new Ray(near, far.sub(near).normalize()),
      near.distanceTo(facePosition),
      object.id,
    )
  })()
  const screenEyes = landmarks.eyes?.screen ?? null
  const feet = [landmarks.leftFoot, landmarks.rightFoot]
  const measuredFeet = feet.some(Boolean)
    ? feet.filter(Boolean)
    : [landmarks.footLevel]
  const framing = projectedBounds(view, [object])
  const subjectCenter = rectCenter(framing.unclippedBounds)
  const depth = viewDepth(view, center)
  const frameHeight = framing.unclippedBounds?.height ?? 0
  return {
    objectId: object.id,
    framing,
    center: subjectCenter,
    depth,
    relativeToGroup: {
      screenOffset:
        subjectCenter && groupCenter
          ? subjectCenter.clone().sub(groupCenter)
          : null,
      depthOffset: depth - groupDepth,
    },
    landmarks,
    missing: Object.entries(landmarks)
      .filter(([, point]) => point === null)
      .map(([name]) => name),
    headCropped: landmarks.headTop ? !landmarks.headTop.inFrustum : null,
    feetCropped: measuredFeet.some((point) => point && !point.inFrustum),
    facing,
    forwardSource: forward
      ? ('provided' as const)
      : faceForward
        ? ('inferred' as const)
        : null,
    faceVisible:
      face && facing !== null
        ? face.inFrustum && facing > 0 && !occluder?.objectId
        : null,
    faceOccluder: occluder?.objectId ?? null,
    faceVisibilityApproximations: occluder?.approximations ?? [],
    faceVisibilityMethod:
      face && facing !== null ? ('bone-ray' as const) : null,
    eyeSafe: screenEyes
      ? screenEyes.x >= margin &&
        screenEyes.x <= 1 - margin &&
        screenEyes.y >= margin &&
        screenEyes.y <= 1 - margin &&
        landmarks.eyes?.inFrustum === true
      : null,
    lookRoom:
      screenEyes && facePosition && faceForward
        ? (() => {
            const look = positionOnScreen(
              view,
              facePosition.clone().add(faceForward.clone().normalize()),
            ).screen
            if (!look || Math.abs(look.x - screenEyes.x) < 0.001) return null
            const left = look.x < screenEyes.x
            return {
              direction: left ? ('left' as const) : ('right' as const),
              room: left ? screenEyes.x : 1 - screenEyes.x,
            }
          })()
        : null,
    shotSize:
      frameHeight >= 2
        ? 'close-up'
        : frameHeight >= 1
          ? 'medium'
          : frameHeight >= 0.4
            ? 'full'
            : frameHeight > 0
              ? 'wide'
              : null,
  }
}

function rectCenter(
  bounds: ReturnType<typeof projectedBounds>['unclippedBounds'],
) {
  return bounds
    ? new Vector2(
        (bounds.left + bounds.right) / 2,
        (bounds.top + bounds.bottom) / 2,
      )
    : null
}

function viewDepth(view: CameraView, point: Vector3) {
  return point.clone().sub(view.position).dot(view.forward)
}

export function composition(
  view: CameraView,
  subjects: readonly SpatialObject[],
  index: SpatialIndex,
  options: FramingOptions,
) {
  const {safeMargin = 0.05, front} = options
  requireInput(
    Number.isFinite(safeMargin) && safeMargin >= 0 && safeMargin < 0.5,
    '安全边距无效',
  )
  const extent = projectedBounds(view, subjects)
  const groupDepth =
    subjects.reduce(
      (sum, object) =>
        sum + viewDepth(view, object.bounds.getCenter(new Vector3())),
      0,
    ) / subjects.length
  const bounds = extent.unclippedBounds
  const center = rectCenter(bounds)
  const intersections = [1 / 3, 2 / 3].flatMap((x) =>
    [1 / 3, 2 / 3].map((y) => new Vector2(x, y)),
  )
  const ruleOfThirds = center
    ? intersections
        .map((point) => ({point, distance: point.distanceTo(center)}))
        .sort((a, b) => a.distance - b.distance)[0]
    : null
  const margins = bounds
    ? {
        left: bounds.left,
        right: 1 - bounds.right,
        top: bounds.top,
        bottom: 1 - bounds.bottom,
      }
    : null
  return {
    ...extent,
    center,
    depth: groupDepth,
    centerOffset: center?.clone().subScalar(0.5) ?? null,
    ruleOfThirds,
    margins,
    safeFrame: screenRect(
      safeMargin,
      safeMargin,
      1 - safeMargin,
      1 - safeMargin,
    ),
    insideSafeFrame:
      margins !== null &&
      Object.values(margins).every((margin) => margin >= safeMargin) &&
      !extent.cropped.near &&
      !extent.cropped.far,
    subjects: subjects.map((object) =>
      character(
        view,
        object,
        index,
        front?.[object.id],
        safeMargin,
        center,
        groupDepth,
      ),
    ),
  }
}
