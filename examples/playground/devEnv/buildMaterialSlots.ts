// Run with tsx after rebuilding the bundled GLBs.
import {readFileSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {seedAssetsManifest} from '../../../packages/workbench/src/scene/assetLibrary/seedAssetsManifest'
import {glbSlots} from '../../../packages/workbench/src/scene/materials/glbSlots'

const slots = Object.fromEntries(
  seedAssetsManifest.models.map((model) => {
    const file = readFileSync(
      resolve(
        __dirname,
        '../../../packages/workbench/assets/models',
        model.file,
      ),
    )
    const json = JSON.parse(
      file.toString('utf8', 20, 20 + file.readUInt32LE(12)),
    )
    return [model.contentHash, glbSlots(json)]
  }),
)
writeFileSync(
  resolve(__dirname, '../src/seedMaterialSlots.json'),
  JSON.stringify(slots, null, 2) + '\n',
)
