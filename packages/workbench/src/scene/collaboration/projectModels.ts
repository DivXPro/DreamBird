import type {Library} from '../assetLibrary/library'
import type {LibrarySource} from '../assetLibrary/source'
import type {EditCommand} from '../agent/editCommands'
import {geometryId} from '../modeling/geometryId'
import {usableAssets, projectAssets} from './domainAssets'
import {setMappingProject} from './mappingState'
import {readAssetBytes} from '../modeling/importBytes'
import {LibraryError} from '../assetLibrary/source'
import {assetFailure, assetMessages} from './assetValidation'

export function attachProjectAssets(library: Library) {
  let models = projectAssets(undefined)
  let signatures: string[] = []
  let failures = new Map<string, string>()
  const urls = new Map<string, string>()
  const source: LibrarySource = {
    id: 'project',
    async listEntries(kind) {
      return models
        .map((m) => m.entry)
        .filter((entry) => !kind || entry.kind === kind)
    },
    async getEntry(id) {
      if (failures.has(id)) throw new LibraryError('corrupt', failures.get(id)!)
      return models.find((m) => m.entry.id === id)?.entry
    },
    async getBlobUrl(blobId) {
      const id = blobId.slice('project:'.length)
      if (failures.has(id)) throw new LibraryError('corrupt', failures.get(id)!)
      const known = urls.get(blobId)
      if (known) return known
      const model = models.find(
        (m) => m.entry.kind !== 'pose' && m.entry.blobId === blobId,
      )
      if (!model || !('modelBytes' in model))
        throw new Error('Missing project model')
      const failure = assetFailure(model)
      if (failure) throw new LibraryError('corrupt', assetMessages[failure])
      const bytes = new Uint8Array(readAssetBytes(model.modelBytes))
      const url = URL.createObjectURL(
        new Blob([bytes], {type: 'model/gltf-binary'}),
      )
      urls.set(blobId, url)
      return url
    },
  }
  const release = library.mountSource(source)
  return {
    sync(state: unknown) {
      setMappingProject(library, state)
      const next = usableAssets(state)
      const valid = new Set(next)
      failures = new Map()
      for (const asset of projectAssets(state))
        if (!valid.has(asset))
          failures.set(
            asset.entry.id,
            assetMessages[assetFailure(asset) ?? 'DUPLICATE'],
          )
      const keys = next.map((asset) =>
        JSON.stringify([
          asset.entry,
          'boneMappings' in asset && asset.boneMappings,
        ]),
      )
      if (
        keys.length === signatures.length &&
        keys.every((key, i) => key === signatures[i])
      )
        return
      signatures = keys
      models = next
      for (const [id, url] of urls)
        if (
          !models.some((m) => m.entry.kind !== 'pose' && m.entry.blobId === id)
        ) {
          URL.revokeObjectURL(url)
          urls.delete(id)
        }
      library.refreshSources()
    },
    close() {
      setMappingProject(library, undefined)
      failures.clear()
      for (const url of urls.values()) URL.revokeObjectURL(url)
      urls.clear()
      models = []
      release()
    },
  }
}

export function modelCommand({
  name,
  rig,
  boneCount,
  vertexCount,
  glb,
}: {
  name: string
  rig: string
  boneCount: number
  vertexCount: number
  glb: ArrayBuffer
}): EditCommand {
  const upload = new Uint8Array(glb)
  if (upload.length > 4 * 1024 * 1024) throw new Error('Model exceeds 4 MiB')
  return {
    uid: 'model-' + geometryId(upload),
    operation: 'import_asset',
    args: [name.trim(), rig, boneCount, vertexCount, Date.now()],
    upload,
  }
}

export function poseCommand(
  name: string,
  pose: Pick<
    import('../assetLibrary/types').PoseEntry,
    'rig' | 'bones' | 'coordinateSystem'
  >,
): EditCommand {
  const upload = new TextEncoder().encode(JSON.stringify(pose))
  return {
    uid: 'pose-' + geometryId(upload),
    operation: 'import_asset',
    args: [name.trim(), pose.rig, 0, 0, Date.now()],
    upload,
  }
}
export async function prepareModels(
  files: File[],
  options: {
    glbAsPose?: boolean
    targetRig?: string
    targetBoneNames?: string[]
    requireModel?: boolean
  } = {requireModel: true},
) {
  if (
    !Array.isArray(files) ||
    !files.length ||
    files.some((file) => typeof File === 'undefined' || !(file instanceof File))
  )
    throw new Error('Expected model files')
  const {planImport, realImportDeps} = await import(
    '../assetLibrary/importPipeline'
  )
  const inputs = files.filter((file) =>
    /\.(glb|gltf|fbx|pose\.json)$/i.test(file.name),
  )
  const plan = await planImport(
    inputs,
    {listEntries: async () => []},
    realImportDeps(files, true),
    undefined,
    options,
  )
  const commands: EditCommand[] = []
  for (const item of plan.items) {
    if (item.type === 'model') commands.push(modelCommand(item))
    if (item.type === 'pose')
      commands.push(
        poseCommand(item.name, {
          rig: item.rig,
          bones: item.bones,
          coordinateSystem: item.coordinateSystem,
        }),
      )
    if (item.type === 'animation') {
      const upload = new Uint8Array(item.glb)
      commands.push({
        uid: 'animation-' + geometryId(upload),
        operation: 'import_asset',
        args: [
          item.name.trim(),
          item.rig,
          Math.round(item.duration * 1000000),
          0,
          Date.now(),
        ],
        upload,
      })
    }
  }
  if (options.requireModel && !commands.some((e) => e.uid.startsWith('model-')))
    throw new Error('Missing model')
  if (
    !commands.length ||
    plan.items.some((item) => item.type === 'skip' && !item.duplicate)
  )
    throw new Error('Expected a valid GLB, GLTF or FBX model')
  const unique = [...new Map(commands.map((e) => [e.uid, e])).values()]
  if (
    unique.some((e) => e.upload!.length > 4 * 1024 * 1024) ||
    unique.reduce((n, e) => n + e.upload!.length, 0) > 8 * 1024 * 1024 - 65536
  )
    throw new Error('Asset upload exceeds size limit')
  return unique
}
