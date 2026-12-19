// Run with node after rebuilding the seed model GLBs. Match useNormalizedModel
// on the host without loading meshes or textures in the authority process.
import {NodeIO} from '@gltf-transform/core'
import {ALL_EXTENSIONS} from '@gltf-transform/extensions'
import draco from 'draco3dgltf'
import {readdirSync, writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {Box3} from 'three'
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js'
const folder = new URL('../../assets/models/', import.meta.url)
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({'draco3d.decoder': await draco.createDecoderModule()})
const result = {}
for (const file of readdirSync(folder)
  .filter((f) => f.endsWith('.glb'))
  .sort()) {
  const doc = await io.read(fileURLToPath(new URL(file, folder)))
  for (const material of doc.getRoot().listMaterials()) material.dispose()
  for (const texture of doc.getRoot().listTextures()) texture.dispose()
  for (const ext of doc.getRoot().listExtensionsUsed())
    if (ext.extensionName === 'KHR_draco_mesh_compression') ext.dispose()
  const bytes = await io.writeBinary(doc)
  const {scene} = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
    '',
  )
  scene.updateMatrixWorld(true)
  const bones = []
  scene.traverse((o) => {
    if (o.isBone) bones.push(o)
  })
  const mixamo = ['Hips', 'Head', 'LeftFoot', 'RightFoot'].every((t) =>
    bones.some((b) =>
      b.name.match(new RegExp('^mixamorig[:_]?' + t + '$', 'i')),
    ),
  )
  const bounds = new Box3().setFromObject(scene, mixamo)
  if (!Number.isFinite(bounds.min.y)) throw new Error(file)
  const model = {
    lift: -bounds.min.y,
    scale: mixamo ? 1.8 / (bounds.max.y - bounds.min.y) : 1,
  }
  if (bones.length) {
    model.bones = {}
    for (const b of bones) {
      if (!b.parent.isBone && !b.parent.matrixWorld.equals(scene.matrixWorld))
        throw new Error('Unexpected rig root ' + file)
      model.bones[b.name] = {
        parent: b.parent.isBone ? b.parent.name : null,
        position: b.position.toArray(),
        rotation: b.quaternion.toArray(),
        scale: b.scale.toArray(),
      }
    }
  }
  result[file] = model
}
writeFileSync(
  new URL(
    '../../../../examples/playground/src/anchorPivots.json',
    import.meta.url,
  ),
  JSON.stringify(result, null, 0) + '\n',
)
