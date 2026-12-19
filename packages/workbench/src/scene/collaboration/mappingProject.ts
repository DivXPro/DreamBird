import {useEffect, useState} from 'react'
import type {Object3D} from 'three'
import {getLibrary} from '../assetLibrary/library'
import {jointBindings} from './boneIdentity'
import {projectModels} from './domainAssets'

import {mappingProject} from './mappingState'
export {mappingProject} from './mappingState'
export function useMappingVersion(modelId?: string) {
  const [revision, setRevision] = useState('')
  useEffect(() => {
    if (!modelId?.startsWith('model-')) return
    const library = getLibrary()
    const sync = () =>
      setRevision(
        JSON.stringify(
          projectModels(mappingProject(library)).find(
            (asset) => asset.entry.id === modelId,
          )?.boneMappings ?? [],
        ),
      )
    const close = library.subscribe(sync)
    sync()
    return close
  }, [modelId])
  return revision
}
export function bindJointNames(gltf: {
  scene: Object3D
  parser: {json: any; associations: {get(obj: Object3D): unknown}}
}) {
  const bindings = jointBindings(gltf.parser.json)
  gltf.scene.traverse((obj) => {
    const node = (
      gltf.parser.associations.get(obj) as {nodes?: number} | undefined
    )?.nodes
    if (node !== undefined && bindings.has(node)) obj.name = bindings.get(node)!
  })
}
