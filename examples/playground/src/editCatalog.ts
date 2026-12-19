import {anchorSurface} from '../../../packages/workbench/src/scene/collaboration/anchorCalibration'
import {validateGlb} from '../../../packages/workbench/src/scene/collaboration/domainAssets'
import {Group} from 'three'
import anchorPivots from './anchorPivots.json'
import seedSlots from './seedMaterialSlots.json'
import {buildBuiltinPoseEntries} from '../../../packages/workbench/src/scene/assetLibrary/seedBuiltinPoses'
import {actorRig} from './editRig'
import {seedAssetsManifest} from '../../../packages/workbench/src/scene/assetLibrary/seedAssetsManifest'

// Both playground hosts authorize the same bundled assets. A client cannot
// register additional IDs by sending an edit or importing a scene.
export function editCatalog(
  modelBytes?: (id: string) => Uint8Array | undefined,
) {
  return {
    animationCatalog: {
      // Generated from the bundled GLBs by build_anchor_pivots.mjs.
      anchorPivots: new Map(
        seedAssetsManifest.models.flatMap((m) => {
          const pivot = anchorPivots[m.file as keyof typeof anchorPivots]
          if (!pivot) return []
          const id = m.entryId ?? 'seed-model-' + m.contentHash
          function surface() {
            // The viewport excludes skinned characters from static ground.
            if (m.boneCount > 0) return new Group()
            const bytes = modelBytes?.(id)
            if (!bytes) throw new Error('Missing terrain model: ' + id)
            const {gltf, binary} = validateGlb(bytes, false)
            return anchorSurface(gltf, binary)
          }
          return [
            [
              id,
              {...pivot, modelScale: pivot.scale, ...(modelBytes && {surface})},
            ] as const,
          ]
        }),
      ),
      gestures: new Map(
        buildBuiltinPoseEntries()
          .filter((entry) => entry.id.startsWith('seed-pose-qbx-hands-'))
          .map((entry) => [entry.id, entry] as const),
      ),
      // X Bot and Y Bot share joint names, but have different bind transforms.
      rigBones: new Map([
        ['rig-16a71e249f45355b', new Set(Object.keys(actorRig().rig.parents))],
      ]),
      modelRigs: new Map(
        seedAssetsManifest.models
          .filter((m) => m.boneCount > 0)
          .map(
            (m) => [m.entryId ?? 'seed-model-' + m.contentHash, m.rig] as const,
          ),
      ),
      clips: new Map(
        seedAssetsManifest.animations.map(
          (a) =>
            [
              'seed-animation-' + a.contentHash,
              {rig: a.rig, durationMs: a.duration * 1000},
            ] as const,
        ),
      ),
    },
    modelSlots: new Map(
      seedAssetsManifest.models.map(
        (m) =>
          [
            m.entryId ?? 'seed-model-' + m.contentHash,
            (seedSlots as Record<string, string[]>)[m.contentHash] ?? [],
          ] as const,
      ),
    ),
    registeredModels: new Set(
      seedAssetsManifest.models.map(
        (model) => model.entryId ?? 'seed-model-' + model.contentHash,
      ),
    ),
  }
}
