import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {Box3, Raycaster, Vector3} from 'three'
import {createGLTFLoader} from '../assetLibrary/gltfLoader'
import {geometryId} from '../modeling/geometryId'
import {inlineBytes} from '../modeling/importBytes'
import {calibrateAnchor, anchorSurface} from './anchorCalibration'
import {prepareAnchorDecoder} from './anchorDecoder'
import {anchorGlbFixture} from './anchorGlbFixture'
import {catalogContext, verifiedAssetGlb, validateGlb} from './domainAssets'

function stored(bytes: Uint8Array) {
  return {
    entry: {kind: 'model', rig: 'unknown', id: 'model-' + geometryId(bytes)},
    bones: ['Forged'],
    anchorPivot: {lift: 123, scale: 4},
    modelBytes: inlineBytes(bytes),
  }
}
function pivot(asset: ReturnType<typeof stored>) {
  return catalogContext(
    {libraryAssets: [asset]},
    {models: new Set(['chair'])},
  )?.animationCatalog?.anchorPivots?.get(asset.entry.id)
}

test('restored project calibration uses the GLB hierarchy, skin weights and source geometry', async () => {
  const glb = anchorGlbFixture()
  const {scene} = await createGLTFLoader().parseAsync(glb, '')
  scene.updateMatrixWorld(true)
  const asset = stored(new Uint8Array(glb))
  const calibrated = pivot(asset)
  expect(calibrated).toMatchObject({
    lift: -new Box3().setFromObject(scene).min.y,
    scale: 1,
    bones: {
      Armature: {
        nonBone: true,
        parent: null,
        position: [2, 1, 0],
        scale: [2, 2, 2],
      },
      Hips: {parent: 'Armature'},
      Head: {parent: 'Hips', position: [0, 2, 0]},
    },
  })
  expect(calibrated?.bones?.Forged).toBeUndefined()
  expect(pivot(JSON.parse(JSON.stringify(asset)))?.bones).toEqual(
    calibrated?.bones,
  )
  asset.modelBytes += 'Ā'
  expect(pivot(asset)).toBeUndefined()
})

test('even a matching digest cannot authorize nonfinite vertex data', () => {
  const glb = anchorGlbFixture()
  new DataView(glb).setFloat32(glb.byteLength - 96, NaN, true)
  expect(pivot(stored(new Uint8Array(glb)))).toBeUndefined()
})

test('compressed imported Mixamo calibration matches independently generated renderer bounds', async () => {
  await prepareAnchorDecoder()
  const bytes = readFileSync(
    join(__dirname, '../../../assets/models/Y Bot.glb'),
  )
  const asset = stored(new Uint8Array(bytes))
  const {gltf, binary} = verifiedAssetGlb(
    asset.entry.id,
    asset.modelBytes,
    false,
  )
  const result = calibrateAnchor(gltf, binary)
  expect(result.scale).toBeCloseTo(0.999990445001044, 6)
  expect(result.lift).toBeCloseTo(0, 6)
  expect(result.modelScale).toBe(result.scale)
  expect(result.bones?.mixamorigHead).toBeDefined()
}, 20000)

test('rigid models recover metric pivots without legacy rig metadata and reject forged accessor bounds', async () => {
  const {BoxGeometry, Group, Mesh} = await import('three')
  const {exportModelGLB} = await import('../assetLibrary/exportGLB')
  await prepareAnchorDecoder()
  const root = new Group()
  const surface = new Mesh(new BoxGeometry(2, 100, 1))
  surface.position.set(1, 2, 3)
  root.add(surface)
  const glb = await exportModelGLB(root, 'meters')
  const asset = stored(new Uint8Array(glb))
  Reflect.deleteProperty(asset, 'bones')
  expect(pivot(asset)).toMatchObject({scale: 0.01, lift: 48})
  const {gltf, binary} = verifiedAssetGlb(
    asset.entry.id,
    asset.modelBytes,
    false,
  )
  const terrain = pivot(asset)!.surface!()
  const ray = new Raycaster(new Vector3(1, 60, 3), new Vector3(0, -1, 0))
  expect(ray.intersectObject(terrain)[0].point.y).toBeCloseTo(52)
  expect(pivot(asset)!.surface!()).not.toBe(terrain)
  const index = gltf.meshes[0].primitives[0].attributes.POSITION
  gltf.accessors[index].min[1] = -999
  expect(() => calibrateAnchor(gltf, binary)).toThrow(
    'Inconsistent mesh bounds',
  )
})

function renderable(doc: unknown, binary: Uint8Array) {
  const text = JSON.stringify(doc)
  const data = new TextEncoder().encode(
    text.padEnd(Math.ceil(text.length / 4) * 4),
  )
  const glb = new ArrayBuffer(data.length + 28 + binary.length)
  new Uint32Array(glb, 0, 5).set([
    0x46546c67,
    2,
    glb.byteLength,
    data.length,
    0x4e4f534a,
  ])
  new Uint8Array(glb, 20).set(data)
  new Uint32Array(glb, data.length + 20, 2).set([binary.length, 0x004e4942])
  new Uint8Array(glb, data.length + 28).set(binary)
  return glb
}

test('weighted skin morphs, punctuation and repeated mesh labels follow the loader', async () => {
  const {gltf, binary} = validateGlb(new Uint8Array(anchorGlbFixture()), false)
  gltf.meshes[0].primitives[0].targets = [{POSITION: 0}]
  gltf.meshes[0].weights = [0.2]
  gltf.nodes[3].weights = [0.5]
  gltf.nodes[2].name = 'mixamorig:Head'
  gltf.nodes[3].name = 'Armature'
  const glb = renderable(gltf, binary)
  const {scene} = await createGLTFLoader().parseAsync(glb, '')
  scene.updateMatrixWorld(true)
  const result = pivot(stored(new Uint8Array(glb)))!
  expect(result.bones?.mixamorigHead?.parent).toBe('Hips')
  expect(result.lift).toBeCloseTo(-new Box3().setFromObject(scene).min.y)
  expect(result.lift).toBeCloseTo(2)
  gltf.nodes[2].name = 'Hips'
  expect(() => calibrateAnchor(gltf, binary)).toThrow('Ambiguous model node')
})

test('rigid morph bounds and indexed GPU instance intersections match GLTFLoader', async () => {
  const {gltf, binary} = validateGlb(new Uint8Array(anchorGlbFixture()), false)
  delete gltf.skins
  gltf.extensionsUsed = ['EXT_mesh_gpu_instancing']
  gltf.nodes = [
    {
      mesh: 0,
      extensions: {EXT_mesh_gpu_instancing: {attributes: {TRANSLATION: 1}}},
    },
  ]
  gltf.scenes = [{nodes: [0]}]
  gltf.meshes = [
    {
      primitives: [
        {attributes: {POSITION: 0}, targets: [{POSITION: 0}], indices: 2},
      ],
    },
  ]
  gltf.accessors[1] = {
    bufferView: 0,
    componentType: 5126,
    type: 'VEC3',
    count: 2,
    byteOffset: 36,
  }
  gltf.accessors[2] = {
    bufferView: 0,
    componentType: 5123,
    type: 'SCALAR',
    count: 3,
    byteOffset: 60,
  }
  const view = new DataView(binary.buffer, binary.byteOffset, binary.length)
  view.setFloat32(40, -2, true)
  view.setFloat32(48, 4, true)
  view.setUint16(62, 1, true)
  view.setUint16(64, 2, true)
  const glb = renderable(gltf, binary)
  const {scene} = await createGLTFLoader().parseAsync(glb, '')
  scene.updateMatrixWorld(true)
  const result = pivot(stored(new Uint8Array(glb)))!
  expect(result.lift).toBeCloseTo(-new Box3().setFromObject(scene).min.y)
  expect(result.lift).toBeCloseTo(4)
  const ray = new Raycaster(new Vector3(4.2, 0, 1), new Vector3(0, 0, -1))
  expect(ray.intersectObject(result.surface!())[0].point).toEqual(
    ray.intersectObject(scene)[0].point,
  )
  view.setUint16(64, 3, true)
  expect(() => anchorSurface(gltf, binary)).toThrow(
    'Triangle index out of range',
  )
})

test('the project exporter preserves morph displacement bounds and surface weights', async () => {
  const {BoxGeometry, Group, Mesh} = await import('three')
  const {exportModelGLB} = await import('../assetLibrary/exportGLB')
  await prepareAnchorDecoder()
  const root = new Group()
  const geometry = new BoxGeometry(2, 2, 2)
  const delta = geometry.attributes.position.clone()
  for (let i = 0; i < delta.count; i++) delta.setXYZ(i, 0, 2, 0)
  geometry.morphAttributes.position = [delta]
  geometry.morphTargetsRelative = true
  const mesh = new Mesh(geometry)
  mesh.morphTargetInfluences![0] = 0.25
  root.add(mesh)
  const glb = await exportModelGLB(root, 'meters')
  const result = pivot(stored(new Uint8Array(glb)))!
  expect(result.lift).toBeCloseTo(3)
  const ray = new Raycaster(new Vector3(0, 10, 0), new Vector3(0, -1, 0))
  expect(ray.intersectObject(result.surface!())[0].point.y).toBeCloseTo(1.5)
})
