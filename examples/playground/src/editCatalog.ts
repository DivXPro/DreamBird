import {actorRig} from './editRig'
import {seedAssetsManifest} from '../../../packages/workbench/src/scene/assetLibrary/seedAssetsManifest'

// Both playground hosts authorize the same bundled assets. A client cannot
// register additional IDs by sending an edit or importing a scene.
export function editCatalog() {
  return {
    animationCatalog: {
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
    registeredModels: new Set(
      seedAssetsManifest.models.map(
        (model) => model.entryId ?? 'seed-model-' + model.contentHash,
      ),
    ),
  }
}
