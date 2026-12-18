export const sceneStatePath = '/api/scene'
export const sceneRevisionPath = `${sceneStatePath}/revisions`
export const sceneGeometryPath = `${sceneStatePath}/geometry/`
export const sceneClientIdHeader = 'x-scene-client-id'
export const sceneGeometryHeader = 'x-scene-geometry'
export const sceneGeometryVersion = '1'

export interface SceneRevisionNotice {
  revision: string
  clientId?: string
}
