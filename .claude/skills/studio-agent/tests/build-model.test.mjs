import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

const execFileAsync = promisify(execFile)
const scriptPath = fileURLToPath(
  new URL('../scripts/build-model.mjs', import.meta.url),
)

async function withRecipe(recipe, callback) {
  const dir = await mkdtemp(join(tmpdir(), 'build-model-'))
  const file = join(dir, 'recipe.json')
  await writeFile(file, JSON.stringify(recipe))
  try {
    return await callback(file, dir)
  } finally {
    await rm(dir, {recursive: true, force: true})
  }
}

async function run(recipe, args = []) {
  return withRecipe(recipe, async (file) => {
    const {stdout, stderr} = await execFileAsync(
      process.execPath,
      [scriptPath, file, ...args],
      {encoding: 'utf8'},
    )
    return {json: JSON.parse(stdout), stdout, stderr}
  })
}

async function runError(recipe, args = []) {
  return withRecipe(recipe, async (file) => {
    try {
      await execFileAsync(process.execPath, [scriptPath, file, ...args], {
        encoding: 'utf8',
      })
      assert.fail('expected build-model.mjs to fail')
    } catch (error) {
      if (error.code === 'ERR_ASSERTION') throw error
      return {
        exitCode: error.code,
        envelope: JSON.parse(error.stderr),
      }
    }
  })
}

function assertValidMesh(mesh) {
  assert.ok(Array.isArray(mesh.positions))
  assert.equal(mesh.positions.length % 3, 0)
  assert.ok(mesh.positions.length >= 9)
  if (mesh.indices) {
    assert.equal(mesh.indices.length % 3, 0)
    for (const index of mesh.indices) {
      assert.ok(Number.isInteger(index))
      assert.ok(index >= 0 && index < mesh.positions.length / 3)
    }
  } else {
    assert.equal(mesh.positions.length % 9, 0)
  }
}

test('smooth box becomes indexed saveModel args', async () => {
  const {json} = await run({
    name: 'Box',
    parts: [{shape: 'box', width: 1, height: 2, depth: 3, color: '#112233'}],
  })
  assert.equal(json.name, 'Box')
  assert.equal(json.meshes.length, 1)
  const [mesh] = json.meshes
  assert.equal(mesh.color, '#112233')
  assert.equal(mesh.positions.length, 24 * 3)
  assert.equal(mesh.indices.length, 36)
  assertValidMesh(mesh)
})

test('flat shading duplicates vertices and omits indices', async () => {
  const {json} = await run({
    name: 'Faceted Box',
    parts: [{shape: 'box', shading: 'flat'}],
  })
  const [mesh] = json.meshes
  assert.equal(mesh.positions.length, 36 * 3)
  assert.equal(mesh.indices, undefined)
  assertValidMesh(mesh)
})

test('smooth shading welds non-indexed geometry', async () => {
  const part = {
    shape: 'icosahedron',
    radius: 1,
    detail: 1,
  }
  const flat = await run({
    name: 'Flat',
    parts: [{...part, shading: 'flat'}],
  })
  const smooth = await run({
    name: 'Smooth',
    parts: [{...part, shading: 'smooth'}],
  })
  assert.equal(flat.json.meshes[0].indices, undefined)
  assert.ok(smooth.json.meshes[0].indices)
  assert.ok(
    smooth.json.meshes[0].positions.length <
      flat.json.meshes[0].positions.length,
  )
  assertValidMesh(smooth.json.meshes[0])
})

test('per-part transforms are passed through unchanged', async () => {
  const {json} = await run({
    name: 'Placed',
    parts: [
      {
        shape: 'box',
        position: {x: 1, y: 2, z: 3},
        rotation: {x: 0.1, y: 0.2, z: 0.3},
        scale: {x: 2, y: 3, z: 4},
      },
    ],
  })
  const [mesh] = json.meshes
  assert.deepEqual(mesh.position, {x: 1, y: 2, z: 3})
  assert.deepEqual(mesh.rotation, {x: 0.1, y: 0.2, z: 0.3})
  assert.deepEqual(mesh.scale, {x: 2, y: 3, z: 4})
})

test('rounded box, lathe, extrude, and tube recipes produce valid triangles', async () => {
  const recipes = [
    {
      shape: 'roundedBox',
      width: 1,
      height: 1.4,
      depth: 0.8,
      radius: 0.12,
      segments: 2,
    },
    {
      shape: 'lathe',
      profile: [
        [0, 0],
        [0.25, 0],
        [0.3, 0.2],
        [0.18, 0.6],
      ],
      segments: 12,
      shading: 'flat',
    },
    {
      shape: 'extrude',
      outline: [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      holes: [
        [
          [0.3, 0.3],
          [0.7, 0.3],
          [0.7, 0.7],
          [0.3, 0.7],
        ],
      ],
      depth: 0.2,
      bevelEnabled: true,
    },
    {
      shape: 'tube',
      path: [
        [0, 0, 0],
        [0, 0.3, 0.2],
        [0.4, 0.8, 0.2],
        [0.6, 1.2, 0],
      ],
      radius: 0.05,
      tubularSegments: 8,
      radialSegments: 6,
    },
  ]
  for (const [index, part] of recipes.entries()) {
    const {json} = await run({name: `Shape ${index}`, parts: [part]})
    assertValidMesh(json.meshes[0])
  }
})

test('custom positions and indices are preserved', async () => {
  const {json} = await run({
    name: 'Triangle',
    parts: [
      {
        shape: 'custom',
        positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
        indices: [0, 2, 1],
        color: '#336699',
      },
    ],
  })
  assert.deepEqual(json.meshes[0], {
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    indices: [0, 2, 1],
    color: '#336699',
  })
})

test('invalid fields fail with INVALID_ARGUMENT', async () => {
  const {exitCode, envelope} = await runError({
    name: 'Bad',
    parts: [{shape: 'box', color: 'blue'}],
  })
  assert.equal(exitCode, 1)
  assert.equal(envelope.ok, false)
  assert.equal(envelope.error.code, 'INVALID_ARGUMENT')
  assert.match(envelope.error.message, /color/)
})

test('unknown shape fields are rejected with the allowed list', async () => {
  const {envelope} = await runError({
    name: 'Bad',
    parts: [{shape: 'box', radius: 2}],
  })
  assert.equal(envelope.error.code, 'INVALID_ARGUMENT')
  assert.ok(envelope.error.details.allowed.includes('width'))
  assert.ok(!envelope.error.details.allowed.includes('radius'))
})

test('unknown shapes fail with the supported catalog', async () => {
  const {envelope} = await runError({
    name: 'Bad',
    parts: [{shape: 'sculpt'}],
  })
  assert.equal(envelope.error.code, 'INVALID_ARGUMENT')
  assert.ok(envelope.error.details.supportedShapes.includes('icosahedron'))
})

test('roundedBox rejects a radius larger than half the smallest side', async () => {
  const {envelope} = await runError({
    name: 'Bad rounded box',
    parts: [{shape: 'roundedBox', width: 1, height: 1, depth: 1, radius: 0.6}],
  })
  assert.equal(envelope.error.code, 'INVALID_ARGUMENT')
  assert.match(envelope.error.message, /radius/)
})

test('vertex and byte limits stop oversized output', async () => {
  const recipe = {name: 'Big', parts: [{shape: 'box'}]}
  const vertex = await runError(recipe, ['--max-vertices', '10'])
  assert.equal(vertex.envelope.error.code, 'MODEL_TOO_LARGE')
  assert.equal(vertex.envelope.error.details.maxVertices, 10)

  const bytes = await runError(recipe, ['--max-bytes', '32'])
  assert.equal(bytes.envelope.error.code, 'MODEL_TOO_LARGE')
  assert.equal(bytes.envelope.error.details.maxBytes, 32)

  const unlimited = await run(recipe, ['--max-bytes', '0'])
  assert.equal(unlimited.json.meshes.length, 1)
})

test('--out writes the same JSON that is printed', async () => {
  await withRecipe(
    {name: 'Out', parts: [{shape: 'box'}]},
    async (file, dir) => {
      const out = join(dir, 'model.json')
      const {stdout} = await execFileAsync(
        process.execPath,
        [scriptPath, file, '--out', out],
        {encoding: 'utf8'},
      )
      assert.equal(await readFile(out, 'utf8'), stdout)
    },
  )
})

test('--help lists every supported shape', async () => {
  const {stdout} = await execFileAsync(
    process.execPath,
    [scriptPath, '--help'],
    {
      encoding: 'utf8',
    },
  )
  for (const shape of [
    'box',
    'roundedBox',
    'sphere',
    'icosahedron',
    'cylinder',
    'cone',
    'torus',
    'capsule',
    'plane',
    'lathe',
    'extrude',
    'tube',
    'torusKnot',
    'custom',
  ]) {
    assert.ok(stdout.includes(shape), `help must list ${shape}`)
  }
})
