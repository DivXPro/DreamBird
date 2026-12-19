// The armature wrapper must remain distinct from the animated Hips channel.
export function anchorGlbFixture() {
  const json = JSON.stringify({
    asset: {version: '2.0'},
    buffers: [{byteLength: 96}],
    bufferViews: [{buffer: 0, byteLength: 96}],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, -1, 0],
        max: [1, 1, 0],
      },
      {
        bufferView: 0,
        byteOffset: 36,
        componentType: 5121,
        count: 3,
        type: 'VEC4',
      },
      {
        bufferView: 0,
        byteOffset: 48,
        componentType: 5126,
        count: 3,
        type: 'VEC4',
      },
    ],
    meshes: [
      {primitives: [{attributes: {POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2}}]},
    ],
    scenes: [{nodes: [0, 3]}],
    nodes: [
      {
        name: 'Armature',
        translation: [2, 1, 0],
        scale: [2, 2, 2],
        children: [1],
      },
      {name: 'Hips', children: [2]},
      {name: 'Head', translation: [0, 2, 0]},
      {mesh: 0, skin: 0},
    ],
    skins: [{joints: [1, 2]}],
  })
  const data = new TextEncoder().encode(
    json.padEnd(4 * Math.ceil(json.length / 4)),
  )
  const glb = new ArrayBuffer(data.length + 124)
  new Uint32Array(glb, 0, 5).set([
    0x46546c67,
    2,
    glb.byteLength,
    data.length,
    0x4e4f534a,
  ])
  new Uint8Array(glb, 20).set(data)
  new Uint32Array(glb, data.length + 20, 2).set([96, 0x004e4942])
  new Float32Array(glb, data.length + 28).set([
    0, -1, 0, 1, -1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0,
  ])
  return glb
}
