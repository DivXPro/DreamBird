import {
  AnimationClip,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack,
  SkinnedMesh,
  Skeleton,
  Bone,
  Group,
  BoxGeometry,
  Mesh,
  MeshBasicMaterial,
} from 'three'
import {storedMotionSummary} from './motionSummary'
import {executeImport, planImport} from './importPipeline'
import type {ImportDeps} from './importPipeline'
import {Library} from './library'
import type {LibraryBackend, LibraryEntry, ModelEntry} from './types'
import {makeDictT, zhCN} from '../i18n'

// 断言中文文案:注入 zh-CN 词典 t,不依赖全局单例语言
const zhT = makeDictT(zhCN)
const planImportZh = (
  files: File[],
  backend: LibraryBackend,
  deps: ImportDeps,
) => planImport(files, backend, deps, zhT)

function skinnedModel(...bones: string[]): Group {
  const root = new Group()
  for (const name of bones) {
    const b = new Bone()
    b.name = name
    root.add(b)
  }
  root.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()))
  return root
}
const clip = (name: string) => new AnimationClip(name, 1.5, [])
const file = (name: string, content = 'x') => new File([content], name)

function depsFor(
  map: Record<string, {root: Group; animations: AnimationClip[]}>,
): ImportDeps {
  return {
    load: async (f) => {
      const hit = map[f.name]
      if (!hit) throw new Error('无法解析')
      return hit
    },
    exportModel: async () => new TextEncoder().encode('model-glb').buffer,
    exportAnimation: async (_root, c) =>
      new TextEncoder().encode('anim:' + c.name).buffer,
  }
}

function memoryBackend(existing: LibraryEntry[] = []): LibraryBackend {
  const entries = new Map(existing.map((e) => [e.id, e]))
  return {
    id: 'mock',
    listEntries: async (kind) =>
      [...entries.values()].filter((e) => !kind || e.kind === kind),
    getEntry: async (id) => entries.get(id),
    putEntry: async (e) => void entries.set(e.id, e),
    deleteEntry: async (id) => void entries.delete(id),
    putBlob: async () => 'blob-' + Math.random().toString(36).slice(2),
    getBlobUrl: async () => 'blob:x',
    deleteBlob: async () => {},
    listBlobIds: async () => [],
    getRigAliases: async () => [],
    putRigAlias: async () => {},
  }
}

describe('planImport', () => {
  it('模型文件:1 模型 + 动画逐个提取', async () => {
    const plan = await planImportZh(
      [file('hero.fbx')],
      memoryBackend(),
      depsFor({
        'hero.fbx': {
          root: skinnedModel('Hips'),
          animations: [clip('idle'), clip('run')],
        },
      }),
    )
    expect(plan.items.map((i) => i.type)).toEqual([
      'model',
      'animation',
      'animation',
    ])
    expect(plan.items[1]).toMatchObject({name: 'idle', duration: 1.5})
    expect(plan.summary).toContain('模型 ×1')
    expect(plan.summary).toContain('动作 ×2')
  })

  it('纯动画文件:只出动作,不出模型', async () => {
    const root = new Group()
    const b = new Bone()
    b.name = 'Hips'
    root.add(b)
    const plan = await planImportZh(
      [file('walk.fbx')],
      memoryBackend(),
      depsFor({'walk.fbx': {root, animations: [clip('walk')]}}),
    )
    expect(plan.items.map((i) => i.type)).toEqual(['animation'])
  })

  it('模型导出失败:记跳过且不拖垮整批,动作照常提取', async () => {
    const deps = depsFor({
      'kate.fbx': {
        root: skinnedModel('Hips'),
        animations: [clip('idle')],
      },
    })
    deps.exportModel = async () => {
      throw new Error('THREE.GLTFExporter: No valid image data found')
    }
    // 修复前:planImport 直接拒绝,整批导入无声消失
    const plan = await planImportZh([file('kate.fbx')], memoryBackend(), deps)
    expect(plan.items.map((i) => i.type)).toEqual(['skip', 'animation'])
    expect(plan.items[0]).toMatchObject({
      name: 'kate',
      reason: '模型导出失败',
    })
  })

  it('单条动作导出失败:只跳过该条,其余动作保留', async () => {
    const deps = depsFor({
      'mix.fbx': {
        root: skinnedModel('Hips'),
        animations: [clip('bad'), clip('good')],
      },
    })
    const realExportAnim = deps.exportAnimation
    deps.exportAnimation = async (root, c) => {
      if (c.name === 'bad') throw new Error('export boom')
      return realExportAnim(root, c)
    }
    const plan = await planImportZh([file('mix.fbx')], memoryBackend(), deps)
    expect(plan.items.map((i) => i.type)).toEqual([
      'model',
      'skip',
      'animation',
    ])
    expect(plan.items[1]).toMatchObject({
      name: 'mix/bad',
      reason: '动作导出失败',
    })
  })

  it('完全相同的模型已在库中:跳过模型,只收新动作', async () => {
    // 第一层去重:contentHash 命中。假导出器输出固定字节,先算出会命中的 hash
    const probe = await planImportZh(
      [file('a.fbx')],
      memoryBackend(),
      depsFor({'a.fbx': {root: skinnedModel('Hips'), animations: []}}),
    )
    const hash = (probe.items[0] as any).contentHash
    const existing: ModelEntry = {
      id: 'm0',
      kind: 'model',
      name: '角色A',
      rig: 'rig-x',
      blobId: 'b',
      contentHash: hash,
      boneCount: 1,
      vertexCount: 24,
      createdAt: 1,
    }
    const plan = await planImportZh(
      [file('b.fbx')],
      memoryBackend([existing]),
      depsFor({
        'b.fbx': {root: skinnedModel('Hips'), animations: [clip('jump')]},
      }),
    )
    expect(plan.items.map((i) => i.type)).toEqual(['skip', 'animation'])
    expect(plan.items[0]).toMatchObject({
      reason: expect.stringContaining('已存在'),
    })
  })

  it('哈希不同但同族同结构:记入 similar 由用户定', async () => {
    const existing: ModelEntry = {
      id: 'm0',
      kind: 'model',
      name: '角色A',
      rig: 'rig-x',
      blobId: 'b',
      contentHash: 'different',
      boneCount: 1,
      vertexCount: 24,
      createdAt: 1,
    }
    // 让 rig 相同:需要真实骨骼名一致——rigIdOf 是真算的,existing.rig 要对上
    const probePlan = await planImportZh(
      [file('c.fbx')],
      memoryBackend(),
      depsFor({'c.fbx': {root: skinnedModel('Hips'), animations: []}}),
    )
    existing.rig = (probePlan.items[0] as any).rig
    const plan = await planImportZh(
      [file('c.fbx')],
      memoryBackend([{...existing, contentHash: 'different'}]),
      depsFor({'c.fbx': {root: skinnedModel('Hips'), animations: []}}),
    )
    expect(plan.similar).toEqual([
      {index: 0, existingName: '角色A', newName: 'c'},
    ])
  })

  it('姿势 JSON / 无法识别 / 解析失败', async () => {
    const pose = new File(
      [JSON.stringify({rig: 'rig-x', bones: {Hips: {rotation: [0, 0, 0, 1]}}})],
      '弓步.pose.json',
    )
    const plan = await planImportZh(
      [pose, file('empty.fbx'), file('bad.fbx')],
      memoryBackend(),
      depsFor({'empty.fbx': {root: new Group(), animations: []}}),
    )
    expect(plan.items.map((i) => i.type)).toEqual(['pose', 'skip', 'skip'])
    expect(plan.items[0]).toMatchObject({name: '弓步', rig: 'rig-x'})
  })
})

describe('executeImport', () => {
  it('persists source measurements before model calibration and leaves uncalibrated FBX units unknown', async () => {
    const walk = new AnimationClip('walk', 1, [
      new VectorKeyframeTrack('Hips.position', [0, 1], [0, 1, 0, 0, 1, 2]),
    ])
    const backend = memoryBackend()
    const deps = depsFor({
      'metric.glb': {root: skinnedModel('Hips'), animations: [walk]},
      'uncalibrated.fbx': {
        root: skinnedModel('Hips'),
        animations: [new AnimationClip('other', 1, walk.tracks)],
      },
    })
    deps.exportModel = async (root) => {
      root.scale.multiplyScalar(10)
      return new ArrayBuffer(1)
    }
    const plan = await planImportZh(
      [file('metric.glb'), file('uncalibrated.fbx')],
      backend,
      deps,
    )
    await executeImport(plan, [], new Library({sources: [backend]}))
    const entries = await backend.listEntries('animation')
    const summaries = entries.map(
      (a) => a.kind === 'animation' && storedMotionSummary(a),
    )
    expect(summaries).toMatchObject([
      {kind: 'travel', status: 'ready', distance: 2, duration: 1},
      {kind: 'unknown', status: 'unknownUnits'},
    ])
  })

  it('按 choices 丢弃 similar 模型,其余落库并触发事件', async () => {
    const backend = memoryBackend()
    const lib = new Library({sources: [backend]})
    let events = 0
    lib.subscribe(() => events++)
    const plan = await planImportZh(
      [file('hero.fbx')],
      backend,
      depsFor({
        'hero.fbx': {root: skinnedModel('Hips'), animations: [clip('idle')]},
      }),
    )
    plan.similar.push({index: 0, existingName: '旧', newName: 'hero'})
    await executeImport(plan, ['reuse'], lib)
    const entries = await backend.listEntries()
    expect(entries.map((e) => e.kind)).toEqual(['animation']) // 模型被 reuse 丢弃
    expect(events).toBe(1)
  })

  it('choices 选 keep 时模型照常入库', async () => {
    const backend = memoryBackend()
    const lib = new Library({sources: [backend]})
    const plan = await planImportZh(
      [file('hero.fbx')],
      backend,
      depsFor({'hero.fbx': {root: skinnedModel('Hips'), animations: []}}),
    )
    plan.similar.push({index: 0, existingName: '旧', newName: 'hero'})
    await executeImport(plan, ['keep'], lib)
    expect((await backend.listEntries('model')).length).toBe(1)
  })

  it('第二个模型写库失败时保留实际失败项与原始错误', async () => {
    const backend = memoryBackend()
    let writes = 0
    backend.putBlob = async () => {
      writes++
      if (writes === 2) throw new Error('disk full')
      return `blob-${writes}`
    }
    const lib = new Library({sources: [backend]})
    const deps = depsFor({
      'a.fbx': {root: skinnedModel('Hips'), animations: []},
      'b.fbx': {root: skinnedModel('Spine'), animations: []},
    })
    deps.exportModel = async (root) => {
      const names: string[] = []
      root.traverse((object) => names.push(object.name))
      return new TextEncoder().encode(names.join('|')).buffer
    }
    const plan = await planImportZh(
      [file('a.fbx'), file('b.fbx')],
      backend,
      deps,
    )

    await expect(executeImport(plan, [], lib)).rejects.toMatchObject({
      item: {name: 'b', sourceFile: 'b.fbx'},
      cause: new Error('disk full'),
    })
  })
})

it('imports pose coordinate metadata into the library', async () => {
  const coordinateSystem = {
    version: 1,
    space: 'skeleton',
    bones: {
      Hips: {
        parent: null,
        rotation: [0, 0, 0, 1],
        position: [0, 0, 0],
        parentRotation: [0, 0, 0, 1],
      },
    },
  }
  const pose = new File(
    [
      JSON.stringify({
        rig: 'rig-x',
        bones: {Hips: {rotation: [0, 0, 0, 1]}},
        coordinateSystem,
      }),
    ],
    'pose.pose.json',
  )
  const backend = memoryBackend()
  const lib = new Library({sources: [backend]})
  const plan = await planImportZh([pose], backend, depsFor({}))
  await executeImport(plan, [], lib)
  expect((await backend.listEntries())[0]).toMatchObject({coordinateSystem})
})

describe('GLB pose import', () => {
  it('samples the first animation at time zero and keeps the source rest skeleton', async () => {
    const root = skinnedModel('Hips')
    const animation = new AnimationClip('pose', 1, [
      new QuaternionKeyframeTrack(
        'Hips.quaternion',
        [0, 1],
        [0, 0, 0.70710678, 0.70710678, 0, 0, 0, 1],
      ),
    ])
    const backend = memoryBackend()
    const plan = await planImport(
      [file('pose.glb')],
      backend,
      depsFor({'pose.glb': {root, animations: [animation]}}),
      zhT,
      {glbAsPose: true},
    )
    expect(plan.items).toHaveLength(1)
    expect(plan.items[0]).toMatchObject({
      type: 'pose',
      bones: {Hips: {rotation: [0, 0, expect.any(Number), expect.any(Number)]}},
      coordinateSystem: {
        space: 'skeleton',
        bones: {Hips: {rotation: [0, 0, 0, 1]}},
      },
    })
    const item = plan.items[0]
    if (item.type !== 'pose') throw new Error('Expected pose')
    expect(item.bones.Hips.rotation![2]).toBeCloseTo(Math.SQRT1_2)
    const lib = new Library({sources: [backend]})
    await executeImport(plan, [], lib)
    expect((await backend.listEntries())[0]).toMatchObject({
      kind: 'pose',
      coordinateSystem: {space: 'skeleton'},
    })
  })

  it('imports a static skeleton GLB as a pose when explicitly requested', async () => {
    const root = new Group()
    const hips = new Bone()
    hips.name = 'Hips'
    hips.rotation.z = 0.4
    root.add(hips)
    const plan = await planImport(
      [file('pose.glb')],
      memoryBackend(),
      depsFor({'pose.glb': {root, animations: []}}),
      zhT,
      {glbAsPose: true},
    )
    expect(plan.items).toHaveLength(1)
    expect(plan.items[0]).toMatchObject({
      type: 'pose',
      bones: {Hips: {rotation: expect.any(Array)}},
    })
  })

  it('recovers bind-pose axes from a static skinned GLB', async () => {
    const root = new Group()
    const hips = new Bone()
    hips.name = 'Hips'
    const mesh = new SkinnedMesh(new BoxGeometry(), new MeshBasicMaterial())
    root.add(hips, mesh)
    root.updateMatrixWorld(true)
    mesh.bind(new Skeleton([hips]))
    hips.rotation.z = Math.PI / 2
    root.updateMatrixWorld(true)
    const plan = await planImport(
      [file('posed.glb')],
      memoryBackend(),
      depsFor({'posed.glb': {root, animations: []}}),
      zhT,
      {glbAsPose: true},
    )
    const item = plan.items[0]
    if (item.type !== 'pose' || item.coordinateSystem?.space !== 'skeleton')
      throw new Error('Expected pose with bind skeleton')
    expect(item.bones.Hips.rotation![2]).toBeCloseTo(Math.SQRT1_2)
    expect(item.coordinateSystem.bones.Hips.rotation[2]).toBeCloseTo(0)
  })

  it('does not reinterpret an ordinary model import as a pose', async () => {
    const root = skinnedModel('Hips')
    const plan = await planImport(
      [file('model.glb')],
      memoryBackend(),
      depsFor({'model.glb': {root, animations: []}}),
      zhT,
    )
    expect(plan.items.map((item) => item.type)).toEqual(['model'])
  })
})

describe('GLB animation pose channels', () => {
  it('imports matching animation-only nodes using the selected character rig', async () => {
    const root = new Group()
    const hips = new Group()
    hips.name = 'Hips'
    root.add(hips)
    const arm = new Group()
    arm.name = 'Arm'
    hips.add(arm)
    const animation = new AnimationClip('pose', 1, [
      new QuaternionKeyframeTrack(
        'Arm.quaternion',
        [0, 1],
        [0, 0, 0.70710678, 0.70710678, 0, 0, 0, 1],
      ),
    ])
    const plan = await planImport(
      [file('pose.glb')],
      memoryBackend(),
      depsFor({'pose.glb': {root, animations: [animation]}}),
      zhT,
      {
        glbAsPose: true,
        targetRig: 'rig-target',
        targetBoneNames: ['Hips', 'Arm'],
      },
    )
    expect(plan.items[0]).toMatchObject({
      type: 'pose',
      rig: 'rig-target',
      bones: {Arm: {rotation: expect.any(Array)}},
    })
    const item = plan.items[0]
    if (item.type !== 'pose') throw new Error('Expected pose')
    expect(Object.keys(item.bones)).toEqual(['Arm'])
    expect(item.bones.Arm.position).toBeUndefined()
    expect(item.coordinateSystem).toBeUndefined()
  })

  it('does not bind animation-only tracks to an incompatible character', async () => {
    const root = new Group()
    const arm = new Group()
    arm.name = 'OtherArm'
    root.add(arm)
    const animation = new AnimationClip('pose', 1, [
      new QuaternionKeyframeTrack(
        'OtherArm.quaternion',
        [0, 1],
        [0, 0, 0, 1, 0, 0, 0, 1],
      ),
    ])
    const plan = await planImport(
      [file('pose.glb')],
      memoryBackend(),
      depsFor({'pose.glb': {root, animations: [animation]}}),
      zhT,
      {glbAsPose: true, targetRig: 'rig-target', targetBoneNames: ['Arm']},
    )
    expect(plan.items[0].type).toBe('skip')
  })

  it('preserves only authored channels for a skinned partial animation', async () => {
    const root = skinnedModel('Hips', 'Arm')
    const animation = new AnimationClip('pose', 1, [
      new QuaternionKeyframeTrack(
        'Arm.quaternion',
        [0, 1],
        [0, 0, 0.70710678, 0.70710678, 0, 0, 0, 1],
      ),
    ])
    const plan = await planImport(
      [file('pose.glb')],
      memoryBackend(),
      depsFor({'pose.glb': {root, animations: [animation]}}),
      zhT,
      {glbAsPose: true},
    )
    const item = plan.items[0]
    if (item.type !== 'pose') throw new Error('Expected pose')
    expect(Object.keys(item.bones)).toEqual(['Arm'])
    expect(Object.keys(item.bones.Arm)).toEqual(['rotation'])
  })
})

it('retains an authored position track without inventing rotation', async () => {
  const root = skinnedModel('Hips', 'Arm')
  const animation = new AnimationClip('pose', 1, [
    new VectorKeyframeTrack('Hips.position', [0, 1], [1, 2, 3, 4, 5, 6]),
  ])
  const plan = await planImport(
    [file('pose.glb')],
    memoryBackend(),
    depsFor({'pose.glb': {root, animations: [animation]}}),
    zhT,
    {glbAsPose: true},
  )
  const item = plan.items[0]
  if (item.type !== 'pose') throw new Error('Expected pose')
  expect(item.bones).toEqual({Hips: {position: [1, 2, 3]}})
})
