import {Box2, Box3, Vector2, Vector3} from 'three'
import {createSpatialQuery} from '../query'
import {dependencies} from '../snapshot'
import {scopedBudget} from '../types'
import type {Budget, SpatialIndex, SpatialObject} from '../types'
import {
  boundsCorners,
  cameraVersion,
  cameraView,
  copyCamera,
  positionOnScreen,
  requireInput,
  unionBounds,
} from './projection'
import type {SpatialCamera} from './projection'
import {checkCancellation, visibility} from './visibility'
import type {VisibilityOptions} from './visibility'

export type CameraFitOptions = {
  direction?: Vector3
  up?: Vector3
  safeMargin?: number
  frameFill?: number
  focalLength?: number
  focalLengthRange?: Readonly<readonly [number, number]>
}

export type CameraCandidateOptions = CameraFitOptions &
  VisibilityOptions & {
    directions?: readonly Vector3[]
    cameraRadius?: number
  }

export function fit(
  source: SpatialCamera,
  subjects: readonly SpatialObject[],
  options: CameraFitOptions,
) {
  const view = cameraView(source)
  const {
    direction = new Vector3(0, 0, 1).applyQuaternion(view.orientation),
    up = new Vector3(0, 1, 0),
    safeMargin = 0.05,
    frameFill = 1 - 2 * safeMargin,
    focalLength,
    focalLengthRange,
  } = options
  requireInput(
    [...direction.toArray(), ...up.toArray(), safeMargin, frameFill].every(
      Number.isFinite,
    ) &&
      direction.lengthSq() > 0 &&
      up.lengthSq() > 0 &&
      safeMargin >= 0 &&
      safeMargin < 0.5 &&
      frameFill > 0 &&
      frameFill <= 1,
    '摄影机取景参数无效',
  )
  if (focalLengthRange)
    requireInput(
      focalLengthRange.every((value) => Number.isFinite(value) && value > 0) &&
        focalLengthRange[0] <= focalLengthRange[1],
      '焦距范围无效',
    )
  if (focalLength !== undefined)
    requireInput(Number.isFinite(focalLength) && focalLength > 0, '焦距无效')
  const camera = copyCamera(source)
  camera.scale.set(1, 1, 1)
  camera.matrixAutoUpdate = true
  camera.matrixWorldAutoUpdate = true
  const bounds = unionBounds(subjects)
  const target = bounds.getCenter(new Vector3())
  const corners = boundsCorners(bounds)
  const unitDirection = direction.clone().normalize()
  const vertical = up.clone().normalize()
  if (Math.abs(unitDirection.dot(vertical)) > 0.999999) {
    vertical.set(
      Math.abs(unitDirection.z) > 0.9 ? 1 : 0,
      0,
      Math.abs(unitDirection.z) > 0.9 ? 0 : 1,
    )
  }
  camera.up.copy(vertical)
  if ('isPerspectiveCamera' in camera) {
    const requested = focalLength ?? camera.getFocalLength()
    const lens = focalLengthRange
      ? Math.max(focalLengthRange[0], Math.min(focalLengthRange[1], requested))
      : requested
    camera.setFocalLength(lens)
  } else {
    requireInput(
      focalLength === undefined && focalLengthRange === undefined,
      '正交摄影机不接受焦距参数',
    )
  }

  const depths = corners.map((corner) =>
    corner.clone().sub(target).dot(unitDirection),
  )
  const minDistance = Math.max(
    0.000001,
    source.near + Math.max(...depths) + 0.000001,
  )
  const maxDistance = source.far + Math.min(...depths) - 0.000001
  const setPosition = (distance: number) => {
    camera.position.copy(target).addScaledVector(unitDirection, distance)
    camera.lookAt(target)
  }
  const frame = () => {
    const pose = cameraView(camera)
    const screen = corners.map(
      (corner) => positionOnScreen(pose, corner).screen,
    )
    const xs = screen.flatMap((point) => (point ? [point.x] : []))
    const ys = screen.flatMap((point) => (point ? [point.y] : []))
    return {
      left: Math.min(...xs),
      right: Math.max(...xs),
      top: Math.min(...ys),
      bottom: Math.max(...ys),
    }
  }
  const fitsFrame = (extents: ReturnType<typeof frame>) =>
    extents.left >= safeMargin &&
    extents.top >= safeMargin &&
    extents.right <= 1 - safeMargin &&
    extents.bottom <= 1 - safeMargin &&
    Math.max(extents.right - extents.left, extents.bottom - extents.top) <=
      frameFill

  let distance = Math.max(minDistance, maxDistance)
  if ('isPerspectiveCamera' in camera && maxDistance >= minDistance) {
    let lower = minDistance
    let upper = maxDistance
    for (let iteration = 0; iteration < 36; iteration++) {
      const middle = (lower + upper) / 2
      setPosition(middle)
      if (fitsFrame(frame())) upper = middle
      else lower = middle
    }
    distance = upper
  } else if ('isOrthographicCamera' in camera) {
    distance = Math.max(
      minDistance,
      Math.min(maxDistance, view.position.distanceTo(target)),
    )
    setPosition(distance)
    let lower = 0.000001
    let upper = Math.max(1, camera.zoom)
    camera.zoom = upper
    camera.updateProjectionMatrix()
    while (upper < 1_000_000 && fitsFrame(frame())) {
      upper *= 2
      camera.zoom = upper
      camera.updateProjectionMatrix()
    }
    for (let iteration = 0; iteration < 36; iteration++) {
      const middle = (lower + upper) / 2
      camera.zoom = middle
      camera.updateProjectionMatrix()
      if (fitsFrame(frame())) lower = middle
      else upper = middle
    }
    camera.zoom = lower
    camera.updateProjectionMatrix()
  }
  setPosition(distance)
  const extents = frame()
  return {
    camera,
    position: camera.position.clone(),
    quaternion: camera.quaternion.clone(),
    target,
    distance,
    focalLength:
      'isPerspectiveCamera' in camera ? camera.getFocalLength() : null,
    zoom: camera.zoom,
    fits: maxDistance >= minDistance && fitsFrame(extents),
    frameFill: Math.max(
      extents.right - extents.left,
      extents.bottom - extents.top,
    ),
  }
}

export function obstaclesWithin(
  index: SpatialIndex,
  position: Vector3,
  radius: number,
  exclude: ReadonlySet<string>,
  options: Budget = {},
) {
  const query = createSpatialQuery(index)
  const extent = new Box3().setFromCenterAndSize(
    position,
    new Vector3().setScalar(2 * radius),
  )
  const obstacles: {objectId: string; distance: number}[] = []
  for (const object of index.search(extent)) {
    if (!object.visible || exclude.has(object.id)) continue
    const distance =
      query.containsPoint(object.id, position, options) === true
        ? 0
        : query.closestPoint(object.id, position, options).distance
    if (distance <= radius) obstacles.push({objectId: object.id, distance})
  }
  return obstacles.sort(
    (a, b) => a.distance - b.distance || a.objectId.localeCompare(b.objectId),
  )
}

export function evaluateCandidates(
  index: SpatialIndex,
  subjects: readonly SpatialObject[],
  candidates: readonly SpatialCamera[],
  options: CameraCandidateOptions,
) {
  const {
    cameraRadius = 0.15,
    width = 48,
    height = 48,
    safeMargin = 0.05,
    frameFill = 1 - 2 * safeMargin,
    renderer,
    signal,
  } = options
  requireInput(
    Number.isFinite(cameraRadius) && cameraRadius >= 0,
    '摄影机碰撞半径无效',
  )
  requireInput(
    candidates.length > 0 && candidates.length <= 128,
    '机位候选数量无效',
  )
  requireInput(
    Number.isFinite(safeMargin) &&
      safeMargin >= 0 &&
      safeMargin < 0.5 &&
      Number.isFinite(frameFill) &&
      frameFill > 0 &&
      frameFill <= 1,
    '摄影机取景参数无效',
  )
  options = scopedBudget(options)
  const revision = dependencies(index)
  return candidates
    .map((camera, candidateIndex) => {
      checkCancellation(signal)
      const view = cameraView(camera)
      const [collision = null] = obstaclesWithin(
        index,
        view.position,
        cameraRadius,
        new Set(),
        options,
      )
      const result = visibility(camera, view, index.objects, subjects, {
        ...options,
        width,
        height,
        renderer,
        signal,
      })
      const poorlyFramed = result.subjects.filter(
        (subject) =>
          subject.referencePixels === 0 ||
          Object.values(subject.cropped).some(Boolean),
      ).length
      const extent = new Box2()
      const corner = new Vector2()
      for (const {screenBounds} of result.subjects) {
        if (!screenBounds) continue
        extent.expandByPoint(corner.set(screenBounds.left, screenBounds.top))
        extent.expandByPoint(
          corner.set(screenBounds.right, screenBounds.bottom),
        )
      }
      const aggregateSize = extent.getSize(corner)
      const insideSafeFrame =
        !extent.isEmpty() &&
        extent.min.x >= safeMargin &&
        extent.min.y >= safeMargin &&
        extent.max.x <= 1 - safeMargin &&
        extent.max.y <= 1 - safeMargin &&
        Math.max(aggregateSize.x, aggregateSize.y) <= frameFill
      const maximumOcclusion = Math.max(
        0,
        ...result.subjects.map((subject) => subject.occlusion ?? 1),
      )
      const minimumCoverage = Math.min(
        1,
        ...result.subjects.map((subject) => subject.coverage),
      )
      return {
        camera,
        candidateIndex,
        cameraVersion: cameraVersion(camera, view),
        dependencies: revision,
        collision,
        poorlyFramed,
        insideSafeFrame,
        maximumOcclusion,
        minimumCoverage,
        visibility: result,
      }
    })
    .sort(
      (a, b) =>
        Number(Boolean(a.collision)) - Number(Boolean(b.collision)) ||
        a.poorlyFramed - b.poorlyFramed ||
        Number(b.insideSafeFrame) - Number(a.insideSafeFrame) ||
        a.maximumOcclusion - b.maximumOcclusion ||
        b.minimumCoverage - a.minimumCoverage ||
        a.candidateIndex - b.candidateIndex,
    )
}

export function suggestTransform(
  index: SpatialIndex,
  source: SpatialCamera,
  subjects: readonly SpatialObject[],
  options: CameraCandidateOptions,
) {
  const {directions, focalLengthRange, focalLength} = options
  const base =
    options.direction ??
    new Vector3(0, 0, 1).applyQuaternion(cameraView(source).orientation)
  const alternatives = directions ?? [
    base,
    ...[-Math.PI / 6, Math.PI / 6, -Math.PI / 3, Math.PI / 3].map((angle) =>
      base.clone().applyAxisAngle(new Vector3(0, 1, 0), angle),
    ),
  ]
  const lenses =
    focalLengthRange && focalLength === undefined
      ? [undefined, ...focalLengthRange]
      : [focalLength]
  requireInput(alternatives.length * lenses.length <= 128, '机位组合超限')
  const fits = alternatives.flatMap((direction) =>
    lenses.map((lens) => {
      checkCancellation(options.signal)
      return fit(source, subjects, {...options, direction, focalLength: lens})
    }),
  )
  const ranked = evaluateCandidates(
    index,
    subjects,
    fits.map((fit) => fit.camera),
    options,
  ).map((evaluation) => ({...fits[evaluation.candidateIndex], ...evaluation}))
  ranked.sort(
    (a, b) =>
      Number(Boolean(a.collision)) - Number(Boolean(b.collision)) ||
      Number(b.fits) - Number(a.fits),
  )
  return {best: ranked[0] ?? null, candidates: ranked}
}
