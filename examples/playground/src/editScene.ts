import {actorRig} from './editRig'
import {domainFixture} from '../../../packages/workbench/src/scene/collaboration/domainFixture'
import {serializeCustomPose} from '../../../packages/workbench/src/scene/poseMode/poseValue'
import {boxDocument} from '../../../packages/workbench/src/scene/modeling/document'

export function exampleScene(count = 4) {
  const colors = ['#d16a42', '#348f89', '#6379c8', '#ecb744']
  const byObject: Record<string, unknown> = {}
  const entries = Array.from({length: count}, (_, index) => {
    const suffix = index < 26 ? String.fromCharCode(65 + index) : String(index)
    const key = 'Box ' + suffix
    const uid = 'box-' + suffix.toLowerCase()
    const position = {
      x: ((index % 4) - 1.5) * 1.5,
      y: 0.5,
      z: Math.floor(index / 4) * 2,
    }
    byObject[key] = {
      position,
      modelingDocument: boxDocument,
      materialOverrides: {
        body_tbs0x9: {color: colors[index % 4], roughness: 0.5},
      },
    }
    return {key, position, procedural: {schema: 1, uid}}
  })
  byObject.Placements = {list: JSON.stringify(entries)}
  return {
    definitionVersion: '0.4.0',
    revisionHistory: ['collaboration'],
    sheetsById: {
      Scene: {
        staticOverrides: {byObject},
        sequence: {
          type: 'PositionalSequence',
          length: 10,
          subUnitsPerUnit: 24,
          tracksByObject: {},
        },
      },
    },
  }
}

export function jointScene() {
  const state = exampleScene()
  const objects = state.sheetsById.Scene.staticOverrides.byObject
  const extras = domainFixture().sheetsById.Scene.staticOverrides.byObject
  const registry = objects.Placements as {list: string}
  const list = JSON.parse(registry.list)
  const entries = JSON.parse(String(extras.Placements.list))
  for (const entry of entries) {
    if (!['Panel', 'PanelCopy', 'Actor', 'Film'].includes(entry.key)) continue
    if (entry.key === 'Actor') {
      entry.libraryEntryId = 'seed-model-fc55d96ed9b27445'
      const {rig, bones} = actorRig()
      entry.rig = rig
      entry.materialSlots = ['Mannequin_1v05xba', 'Mannequin_1_1x602ml']
      entry.skeletonId = 'rig-16a71e249f45355b'
      extras.Actor.pose = serializeCustomPose(bones)
    }
    entry.position = {x: (list.length - 5.5) * 1.5, y: 0, z: -2}
    objects[entry.key] = extras[entry.key]
    list.push(entry)
  }
  objects.Paths = {
    list: JSON.stringify([{pathKey: 'Rail', characterPathId: 'rail'}]),
  }
  objects.Cameras = {list: JSON.stringify([{cameraKey: 'Shot'}])}
  objects.Rail = {
    points: JSON.stringify(
      [0, 2, 4].map((x, i) => ({
        key: 'P' + (i + 1),
        position: {x, y: 0, z: 0},
      })),
    ),
    progress: 0.5,
  }
  objects.Shot = {pathKey: 'Rail'}
  registry.list = JSON.stringify(list)
  return state
}
