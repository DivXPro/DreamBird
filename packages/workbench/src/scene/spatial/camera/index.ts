import {dependencies} from '../snapshot'
import type {Vector2, Vector3} from 'three'
import type {SpatialIndex} from '../types'
import {composition} from './composition'
import type {FramingOptions} from './composition'
import {evaluateCandidates, fit, suggestTransform} from './placement'
import type {CameraCandidateOptions, CameraFitOptions} from './placement'
import {
  cameraVersion,
  cameraView,
  positionOnScreen,
  projectedBounds,
  rayFromScreen,
  requireInput,
} from './projection'
import type {SpatialCamera} from './projection'
import {analyzeCameraTimeline} from './timeline'
import {groupVisibility, visibility} from './visibility'
import type {VisibilityOptions} from './visibility'

export type {FramingOptions} from './composition'
export type {CameraCandidateOptions, CameraFitOptions} from './placement'
export type {
  CameraClipping,
  ScreenBounds,
  ScreenRect,
  SpatialCamera,
} from './projection'
export type {CameraTimelineOptions} from './timeline'
export type {VisibilityOptions} from './visibility'

export function createCameraAnalyzer(index: SpatialIndex) {
  function revision(camera: SpatialCamera) {
    return {
      dependencies: dependencies(index),
      cameraVersion: cameraVersion(camera, cameraView(camera)),
    }
  }
  const select = (ids: readonly string[]) => {
    requireInput(ids.length > 0, '至少指定一个主体')
    return [...new Set(ids)].map((id) => index.get(id))
  }
  const analyzeVisibility = (
    camera: SpatialCamera,
    ids: readonly string[],
    options: VisibilityOptions = {},
  ) =>
    visibility(camera, cameraView(camera), index.objects, select(ids), options)
  const getScreenBounds = (camera: SpatialCamera, ids: readonly string[]) =>
    projectedBounds(cameraView(camera), select(ids))
  const analyzeComposition = (
    camera: SpatialCamera,
    ids: readonly string[],
    options: FramingOptions = {},
  ) => composition(cameraView(camera), select(ids), index, options)
  return {
    projectPoint(camera: SpatialCamera, point: Vector3) {
      requireInput(point.toArray().every(Number.isFinite), '世界坐标无效')
      return positionOnScreen(cameraView(camera), point)
    },
    unprojectPoint(camera: SpatialCamera, ndc: Vector3) {
      requireInput(ndc.toArray().every(Number.isFinite), '标准化设备坐标无效')
      return ndc.clone().applyMatrix4(cameraView(camera).inverse)
    },
    screenRay(camera: SpatialCamera, ndc: Vector2) {
      requireInput(ndc.toArray().every(Number.isFinite), '标准化设备坐标无效')
      return rayFromScreen(cameraView(camera), ndc)
    },
    getScreenBounds,
    isInFrustum: (camera: SpatialCamera, objectId: string) =>
      getScreenBounds(camera, [objectId]).inFrustum,
    analyzeVisibility,
    analyzeGroupVisibility: (
      camera: SpatialCamera,
      subject: string | readonly string[],
      options: VisibilityOptions = {},
    ) => groupVisibility(camera, cameraView(camera), index, subject, options),
    analyzeOcclusion: analyzeVisibility,
    findOccluders: (
      camera: SpatialCamera,
      objectId: string,
      options: VisibilityOptions = {},
    ) => analyzeVisibility(camera, [objectId], options).subjects[0].occluders,
    measureScreenCoverage: (
      camera: SpatialCamera,
      objectId: string,
      options: VisibilityOptions = {},
    ) => analyzeVisibility(camera, [objectId], options).subjects[0].coverage,
    analyzeComposition,
    analyzeCharacterFraming: analyzeComposition,
    fitCameraToObjects: (
      camera: SpatialCamera,
      ids: readonly string[],
      options: CameraFitOptions = {},
    ) => ({
      ...fit(camera, select(ids), options),
      ...revision(camera),
    }),
    suggestCameraDistance: (
      camera: SpatialCamera,
      ids: readonly string[],
      options: CameraFitOptions = {},
    ) => fit(camera, select(ids), options).distance,
    suggestCameraTransform: (
      camera: SpatialCamera,
      ids: readonly string[],
      options: CameraCandidateOptions = {},
    ) => ({
      ...suggestTransform(index, camera, select(ids), options),
      ...revision(camera),
    }),
    evaluateCameraCandidates: (
      cameras: readonly SpatialCamera[],
      ids: readonly string[],
      options: CameraCandidateOptions = {},
    ) => evaluateCandidates(index, select(ids), cameras, options),
    analyzeCameraTimeline,
  }
}
