import {Group, Mesh} from 'three'
import {exportGLB} from '../assetLibrary/exportGLB'
import {hashBytes} from '../assetLibrary/hash'
import {storeModelAsset} from '../assetLibrary/importPipeline'
import type {Library} from '../assetLibrary/library'
import {LibraryError} from '../assetLibrary/source'

// Snapshot only the body while the requested frame is pinned. The editor's
// helpers live under it, and restoring the playhead can rewrite the same
// geometry buffers and material before the async GLB writer reads them.
export function snapshotBody(body: Mesh) {
  const source = body.material
  const material = Array.isArray(source)
    ? source.map((slot) => slot.clone())
    : source.clone()
  const copy = new Mesh(body.geometry.clone(), material)
  copy.name = 'body'
  copy.position.copy(body.position)
  copy.quaternion.copy(body.quaternion)
  copy.scale.copy(body.scale)
  return copy
}

export async function saveBody(
  library: Library,
  body: Mesh,
  name: string,
  check: () => void,
) {
  // Keep the local pivot and mesh offset, excluding the scene placement.
  // Source attributes are already in metres. Avoid lossy Draco quantization.
  const root = new Group()
  root.add(body)
  try {
    check()
    const glb = await exportGLB(root, [])
    check()
    const contentHash = hashBytes(new Uint8Array(glb))
    const writable = library.writable
    if (!writable) throw new LibraryError('auth', '未配置可写资产库')
    const entries = await writable.listEntries('model')
    check()
    // Library lists already merge identical model hashes. Return the visible
    // writable asset on retry, and never overwrite another model by name.
    const existing = entries.find(
      (entry) => entry.kind === 'model' && entry.contentHash === contentHash,
    )
    if (existing) return existing
    const names = new Set(entries.map((entry) => entry.name))
    let unique = name
    for (let i = 2; names.has(unique); i++) unique = name + ' (' + i + ')'
    const entry = await storeModelAsset(library, {
      name: unique,
      glb,
      contentHash,
      rig: 'static',
      boneCount: 0,
      vertexCount: body.geometry.getAttribute('position').count,
    })
    // putBlobWithEntry is atomic but cannot be interrupted mid-commit.
    // Only roll back the new id, never a pre-existing, deduplicated model.
    try {
      check()
    } catch (error) {
      await library.deleteEntryDeep(entry.id)
      throw error
    }
    return entry
  } finally {
    body.geometry.dispose()
    const materials = Array.isArray(body.material)
      ? body.material
      : [body.material]
    for (const material of materials) material.dispose()
  }
}
