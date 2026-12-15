import {readFileSync} from 'fs'
import {resolve} from 'path'
import {Bone, BoxGeometry, Group, Mesh, MeshBasicMaterial} from 'three'
import {seedAssetsManifest} from './seedAssetsManifest'
import {hashBytes, hashString} from './hash'
import {collectBoneNames, meshStats, rigIdOf} from './rig'

function makeRig(...names: string[]): Group {
  const root = new Group()
  let parent: Bone | undefined
  for (const name of names) {
    const bone = new Bone()
    bone.name = name
    if (parent) parent.add(bone)
    else root.add(bone)
    parent = bone
  }
  return root
}

describe('hashBytes', () => {
  it('同样输入同样输出,不同输入不同输出', () => {
    const a = new Uint8Array([1, 2, 3])
    expect(hashBytes(a)).toBe(hashBytes(new Uint8Array([1, 2, 3])))
    expect(hashBytes(a)).not.toBe(hashBytes(new Uint8Array([1, 2, 4])))
    expect(hashBytes(a)).toMatch(/^[0-9a-f]{16}$/)
  })
  it('hashString 对字符串稳定', () => {
    expect(hashString('abc')).toBe(hashString('abc'))
    expect(hashString('abc')).not.toBe(hashString('abd'))
  })
})

describe('rigIdOf', () => {
  it('标准 Mixamo GLB 骨架匹配内置动作与 Male，缺失骨骼时保持独立', () => {
    const walk = seedAssetsManifest.animations.find(
      (clip) => clip.name === 'Mixamo Locomotion - Walking',
    )!
    const file = readFileSync(
      resolve(__dirname, '../../../assets/animations', walk.file),
    )
    const {nodes} = JSON.parse(
      file.subarray(20, 20 + file.readUInt32LE(12)).toString(),
    ) as {nodes: {name: string}[]}
    const names = nodes
      .map((node) => node.name)
      .filter((name) => name.startsWith('mixamorig'))
    expect(names).toHaveLength(65)
    expect(rigIdOf(makeRig(...names))).toBe(walk.rig)
    expect(walk.rig).toBe(
      seedAssetsManifest.models.find((model) => model.name === 'Male')?.rig,
    )
    expect(rigIdOf(makeRig(...names.slice(1)))).not.toBe(walk.rig)
  })
  it('同一套骨骼名(顺序不同)得到同一个骨架族 id', () => {
    expect(rigIdOf(makeRig('Hips', 'Spine', 'Head'))).toBe(
      rigIdOf(makeRig('Head', 'Hips', 'Spine')),
    )
  })
  it('不同骨骼名得到不同 id', () => {
    expect(rigIdOf(makeRig('Hips'))).not.toBe(rigIdOf(makeRig('Legs')))
  })
  it('没有骨骼返回 static', () => {
    const g = new Group()
    g.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()))
    expect(rigIdOf(g)).toBe('static')
  })
})

describe('meshStats', () => {
  it('统计网格数和顶点数', () => {
    const g = makeRig('Hips')
    g.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()))
    g.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()))
    expect(meshStats(g)).toEqual({meshCount: 2, vertexCount: 48})
  })
})

describe('collectBoneNames', () => {
  it('返回排序后的骨骼名', () => {
    expect(collectBoneNames(makeRig('b', 'a', 'c'))).toEqual(['a', 'b', 'c'])
  })
})
