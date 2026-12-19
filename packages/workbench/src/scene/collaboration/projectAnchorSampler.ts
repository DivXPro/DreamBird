import type {AnimationClip} from 'three'
import {createAnchorWorldSampler} from './sampleAnchorWorld'
import {readAnchorClip} from './readAnchorClip'
import {projectAssets, validateGlb, verifiedAssetGlb} from './domainAssets'
import type {SharedDomainContext} from './domainTexture'

type Resource = {clip: AnimationClip; metersPerUnit?: number}
function decode({gltf, binary}: ReturnType<typeof validateGlb>): Resource {
  const root = gltf.nodes.find(
    (n: {name?: string}) => n.name === 'AnimationRig',
  )
  const metersPerUnit = root?.extras?.animationMetersPerUnit
  return {clip: readAnchorClip(gltf, binary), metersPerUnit}
}

/** The host resolver may only return bytes from its own trusted catalog.
 * Project uploads always use the content-addressed data in this revision. */
export function createProjectAnchorSampler(
  context: SharedDomainContext,
  bundled?: (id: string) => Uint8Array | undefined,
) {
  const cache = new Map<string, {resource: Resource; source?: string}>()
  return createAnchorWorldSampler(context, (id, _model, project) => {
    const upload = projectAssets(project).find((a) => a.entry.id === id)
    if (
      upload &&
      (upload.entry.kind !== 'animation' || !('modelBytes' in upload))
    )
      return
    const source =
      upload && 'modelBytes' in upload ? upload.modelBytes : undefined
    const hit = cache.get(id)
    if (hit && hit.source === source) return hit.resource
    const bytes = source === undefined ? bundled?.(id) : undefined
    const parsed =
      source !== undefined
        ? verifiedAssetGlb(id, source, true)
        : bytes
          ? validateGlb(bytes, true)
          : undefined
    if (!parsed) return
    const resource = decode(parsed)
    if (cache.size >= 8) cache.delete(cache.keys().next().value!)
    cache.set(id, {resource, source})
    return resource
  })
}
