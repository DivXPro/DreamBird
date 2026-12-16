// packages/workbench/src/scene/placementPoseProps.test.ts
/**
 * PlacementManager 姿势注册改造的可测纯件:
 * - countLibraryEntryUsage 的姿势计数对旧裸 id 与新 {kind:'lib'} 都算使用
 * - 注册形态:pose = hidden + 自定义插值器;poseOverride 保留但 hidden(迁移过渡)
 */
import {readFileSync} from 'fs'
import {resolve} from 'path'
import {Bone, Group, Quaternion, Vector3} from 'three'
import {GLTFLoader} from 'three-stdlib'
import {
  hasSkeletalStripLayer,
  parseAnimationTracks,
} from './animationStrips/model'
import {applyPose} from './assetLibrary/pose'
import {
  isPoseEntryUsed,
  posePropConfigShape,
  resolvePlacementPreset,
  shouldApplyPoseDuringPlayback,
  shouldApplyPoseWhenIdle,
  supportsHumanoidPoseProps,
} from './placementPoseProps'
import {poseInterpolate} from './poseMode/poseInterpolate'
import {__primeLibPoseCache} from './poseMode/poseLibResolve'
import {
  parsePoseValue,
  serializeCustomPose,
  serializeLibPose,
} from './poseMode/poseValue'
import {getBuiltinPose} from './poses'

test('isPoseEntryUsed:旧裸 id 与新格式 lib 引用都算使用;custom 不算', () => {
  expect(isPoseEntryUsed('entry_a', 'entry_a')).toBe(true)
  expect(isPoseEntryUsed('{"kind":"lib","id":"entry_a"}', 'entry_a')).toBe(true)
  expect(isPoseEntryUsed('{"kind":"custom","bones":{}}', 'entry_a')).toBe(false)
  expect(isPoseEntryUsed('', 'entry_a')).toBe(false)
})

test('posePropConfigShape:editor=pose + poseInterpolate + 空默认(属性行化)', () => {
  const shape = posePropConfigShape()
  expect(shape.defaultValue).toBe('')
  expect(shape.opts.hidden).toBe(true)
  expect(shape.opts.editor).toBe('pose')
  expect(shape.opts.interpolate).toBe(poseInterpolate)
  expect(typeof shape.opts.label).toBe('function')
})

test('默认姿势/手势只对人形模型显示', () => {
  const plain = new Group()
  expect(supportsHumanoidPoseProps(plain)).toBe(false)
  expect(supportsHumanoidPoseProps(undefined)).toBe(false)

  const humanoid = new Group()
  for (const name of [
    'mixamorig:Hips',
    'mixamorig:Spine',
    'mixamorig:Spine1',
    'mixamorig:Spine2',
    'mixamorig:Neck',
    'mixamorig:Head',
    'mixamorig:LeftShoulder',
    'mixamorig:LeftArm',
    'mixamorig:LeftForeArm',
    'mixamorig:LeftHand',
    'mixamorig:RightShoulder',
    'mixamorig:RightArm',
    'mixamorig:RightForeArm',
    'mixamorig:RightHand',
    'mixamorig:LeftUpLeg',
    'mixamorig:LeftLeg',
    'mixamorig:LeftFoot',
    'mixamorig:RightUpLeg',
    'mixamorig:RightLeg',
    'mixamorig:RightFoot',
  ]) {
    const bone = new Bone()
    bone.name = name
    humanoid.add(bone)
  }
  expect(supportsHumanoidPoseProps(humanoid)).toBe(true)
})

test.each(['X Bot', 'Y Bot'])('%s 套用内置站立姿势后保持直立', async (name) => {
  const bytes = readFileSync(
    resolve(__dirname, `../../assets/models/${name}.glb`),
  )
  const json = JSON.parse(
    bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)),
  )
  const {scene: model} = await new GLTFLoader().parseAsync(
    JSON.stringify({
      asset: json.asset,
      nodes: json.nodes.map(
        ({mesh, skin, ...node}: Record<string, unknown>) => node,
      ),
      skins: json.skins,
      scenes: json.scenes,
      scene: json.scene,
    }),
    '',
  )
  expect(supportsHumanoidPoseProps(model)).toBe(true)
  const placement = new Group()
  placement.rotation.set(0.4, 0.8, 0.2)
  placement.add(model)

  const preset = getBuiltinPose('seed-pose-stand-relaxed')!
  __primeLibPoseCache(preset.id, preset.bones)
  const {resolveBones} = posePropConfigShape(model)
  applyPose(model, resolveBones(parsePoseValue(serializeLibPose(preset.id)))!)

  const hips = model.getObjectByName('mixamorigHips')!
  const head = model.getObjectByName('mixamorigHead')!
  const torsoUp = head
    .getWorldPosition(new Vector3())
    .sub(hips.getWorldPosition(new Vector3()))
    .normalize()
  const placementUp = new Vector3(0, 1, 0).applyQuaternion(placement.quaternion)
  expect(torsoUp.dot(placementUp)).toBeGreaterThan(0.98)
  const original = JSON.stringify(preset)
  const mirrored = resolvePlacementPreset(model, preset, true)!
  expect(mirrored.mixamorigLeftArm.rotation).toBeDefined()
  applyPose(model, mirrored)
  const mirroredUp = head
    .getWorldPosition(new Vector3())
    .sub(hips.getWorldPosition(new Vector3()))
    .normalize()
  expect(mirroredUp.dot(placementUp)).toBeGreaterThan(0.98)
  expect(JSON.stringify(preset)).toBe(original)
})

test('内置姿势与自定义帧在目标髋骨坐标系内插值', () => {
  const armature = new Group()
  armature.rotation.x = Math.PI / 2
  const hips = new Bone()
  hips.name = 'mixamorigHips'
  armature.add(hips)
  const {opts, resolveBones} = posePropConfigShape(armature)

  const preset = getBuiltinPose('seed-pose-stand-relaxed')!
  __primeLibPoseCache(preset.id, preset.bones)
  const custom = serializeCustomPose({
    mixamorigHips: {rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]},
  })
  const mixed = opts.interpolate(serializeLibPose(preset.id), custom, 0.5)
  applyPose(armature, resolveBones(parsePoseValue(mixed))!)

  const worldRotation = hips.getWorldQuaternion(new Quaternion())
  expect(worldRotation.angleTo(new Quaternion())).toBeCloseTo(0.126, 3)
})

test('播放中只在有姿势轨道时逐帧应用姿势(spec §7.1)', () => {
  expect(shouldApplyPoseDuringPlayback(true)).toBe(true)
  expect(shouldApplyPoseDuringPlayback(false)).toBe(false)
})

test('空闲应用门禁:播放中不应用;姿势会话中不抢骨骼(退出后由依赖重跑补刷)', () => {
  // 空闲且非姿势模式 = 应用(值切换/撤销重做/会话退出补刷都走这里)
  expect(shouldApplyPoseWhenIdle(false, false, false)).toBe(true)
  // 播放中 = 不应用(mixer/播放求值独占)
  expect(shouldApplyPoseWhenIdle(true, false, false)).toBe(false)
  // 姿势模式会话中 = 不应用(IK 骨架每帧重解算,applyPose 会被压回;
  // 会话期间值被弹框/撤销/同步改掉时靠退出后的重跑补刷,不在会话里抢)
  expect(shouldApplyPoseWhenIdle(false, true, false)).toBe(false)
  expect(shouldApplyPoseWhenIdle(true, true, false)).toBe(false)
  expect(shouldApplyPoseWhenIdle(false, false, true)).toBe(false)
})

test('旧场景保存的空骨骼动作轨允许应用默认姿势', () => {
  const state = parseAnimationTracks(
    '{"version":1,"tracks":[{"id":"old-skeletal-track","strips":[]}]}',
  )

  expect(state.kind).toBe('tracks')
  expect(
    shouldApplyPoseWhenIdle(false, false, hasSkeletalStripLayer(state)),
  ).toBe(true)
})

test('明确标记的旧版姿势即使 ID 改变也转换父级坐标', () => {
  const armature = new Group()
  armature.rotation.x = Math.PI / 2
  const hips = new Bone()
  hips.name = 'mixamorigHips'
  armature.add(hips)
  const preset = getBuiltinPose('seed-pose-stand-relaxed')!
  __primeLibPoseCache('installed-pose', preset.bones, {
    version: 1,
    space: 'legacy-y-bot',
  })
  const {resolveBones} = posePropConfigShape(armature)
  applyPose(
    armature,
    resolveBones(parsePoseValue(serializeLibPose('installed-pose')))!,
  )
  expect(
    hips.getWorldQuaternion(new Quaternion()).angleTo(new Quaternion()),
  ).toBeCloseTo(0.252, 3)
})

test('骨架坐标姿势按来源和目标的静止轴转换并只输出声明的通道', () => {
  const root = new Group()
  const hips = new Bone()
  hips.name = 'hips'
  hips.rotation.z = Math.PI / 2
  root.add(hips)
  const hand = new Bone()
  hand.name = 'hand'
  hips.add(hand)
  const {resolveBones} = posePropConfigShape(root)
  __primeLibPoseCache(
    'portable-pose',
    {hips: {rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2]}},
    {
      version: 1,
      space: 'skeleton',
      bones: {
        hips: {
          parent: null,
          rotation: [0, 0, 0, 1],
          position: [0, 0, 0],
          parentRotation: [0, 0, 0, 1],
        },
        hand: {
          parent: 'hips',
          rotation: [0, 0, 0, 1],
          position: [0, 0, 0],
          parentRotation: [0, 0, 0, 1],
        },
      },
    },
  )
  const result = resolveBones(
    parsePoseValue(serializeLibPose('portable-pose')),
  )!
  expect(Object.keys(result)).toEqual(['hips'])
  expect(result.hips.position).toBeUndefined()
  const expected = new Quaternion()
    .setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2)
    .multiply(
      new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2),
    )
  expect(
    new Quaternion().fromArray(result.hips.rotation!).angleTo(expected),
  ).toBeCloseTo(0, 5)
})
