import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {applySharedEdits, configureSharedModeling} from './domain'
import {readScene} from './domainScene'
import {domainFixture} from './domainFixture'

configureSharedModeling(
  new WebAssembly.Instance(
    new WebAssembly.Module(
      readFileSync(join(__dirname, '../modeling/kernel.wasm')),
    ),
  ),
)
const edit = (uid: string, source: string) => ({
  uid,
  source: 'target | ' + source,
})
const nested = (value: unknown) => JSON.stringify(JSON.stringify(value))

test.each(['sources', 'loose'])(
  'join then separate by %s restores both transforms and parameter stacks',
  (mode) => {
    const state = domainFixture()
    const original = readScene(state)
    const joined = applySharedEdits(state, [
      edit('box', 'joinMeshes(' + nested(['lamp']) + ')'),
    ])
    expect(joined.exclusive).toBe(true)
    expect(joined.removed).toContain('object:lamp')
    expect(
      readScene(joined.state).items.get('box')!.solid!.shape.sources?.parts,
    ).toHaveLength(2)
    const split = applySharedEdits(joined.state, [
      edit('box', 'separateMesh("' + mode + '","fresh")'),
    ])
    expect(split.created).toContain('object:fresh:1')
    const index = readScene(split.state)
    for (const [before, after] of [
      ['box', 'box'],
      ['lamp', 'fresh:1'],
    ]) {
      expect(index.items.get(after)?.position).toEqual(
        original.items.get(before)?.position,
      )
      expect(index.items.get(after)?.solid).toEqual(
        original.items.get(before)?.solid,
      )
    }
    expect(readScene(state).items.has('lamp')).toBe(true)
  },
)
test('refuses duplicate, shared or stale targets and unknown executable recipes', () => {
  const state = domainFixture()
  for (const ids of [['box'], ['panel'], ['unknown']])
    expect(() =>
      applySharedEdits(state, [edit('box', 'joinMeshes(' + nested(ids) + ')')]),
    ).toThrow()
  for (const code of ['result = load("x")', 'result = arbitrary(1)'])
    expect(() =>
      applySharedEdits(state, [
        edit(
          'box',
          'modeling(' +
            nested([
              {
                op: 'append',
                modifier: {id: 'op1', kind: 'recipe', enabled: true, code},
              },
            ]) +
            ')',
        ),
      ]),
    ).toThrow()
})
test('draw polyline on an empty placement with one topology generation', () => {
  const created = applySharedEdits(domainFixture(), [
    {uid: 'pen', source: 'target = mesh(name="Sketch")'},
    edit(
      'pen',
      'meshEdit(' +
        nested([
          {
            op: 'polyline',
            points: [
              [0, 0, 0],
              [1, 0, 0],
              [1, 1, 0],
            ],
            closed: true,
          },
        ]) +
        ', generation=0)',
    ),
  ])
  const mesh = readScene(created.state).items.get('pen')!.solid!.shape.editable!
  expect(mesh.generation).toBe(1)
  expect(mesh.edges).toHaveLength(3)
  expect(mesh.vertices).toHaveLength(3)
})

test('constraint bounds are recomputed from an authorized source and tracked', () => {
  const state = domainFixture()
  const constraint = {
    kind: 'constraint',
    enabled: true,
    id: 'op1',
    axis: 'X',
    mode: 'above',
    gap: 0.25,
    relativeTo: 'lamp',
  }
  const run = (modifier: unknown) =>
    applySharedEdits(state, [
      edit('box', 'modeling(' + nested([{op: 'append', modifier}]) + ')'),
    ])
  const change = run(constraint)
  expect(change.reads).toContain('mesh:embedded:lamp')
  const effect = readScene(change.state).items.get('box')!.solid!.shape
    .effects![0]
  expect(effect).toMatchObject({
    kind: 'constraint',
    source: JSON.stringify(['Lamp', 'lamp']),
  })
  expect(() => run({...constraint, bounds: [1, 2, 3, 4, 5, 6]})).toThrow()
  expect(() => run({...constraint, relativeTo: 'box'})).toThrow()
  const changed = applySharedEdits(change.state, [
    edit(
      'box',
      'modeling(' +
        nested([{op: 'setParam', id: 'op1', field: 'gap', value: 0.5}]) +
        ')',
    ),
  ])
  expect(changed.reads).toContain('mesh:embedded:lamp')
})
test('a typed preset can be replayed through the validated recipe command', () => {
  const modifier = {
    id: 'op1',
    kind: 'recipe',
    enabled: true,
    code: 'result = cyl(0.5, 1)\n',
  }
  const change = applySharedEdits(domainFixture(), [
    edit('box', 'modeling(' + nested([{op: 'append', modifier}]) + ')'),
  ])
  expect(
    readScene(change.state).items.get('box')!.solid!.shape.effects,
  ).toEqual([modifier])
})

test('draw a new mesh atomically, centered at the first click', () => {
  const draw = [
    {
      op: 'polyline',
      points: [
        [2, 1, 4],
        [3, 1, 4],
        [3, 2, 4],
      ],
      closed: true,
    },
  ]
  const create = (drawing: unknown) =>
    applySharedEdits(domainFixture(), [
      {
        uid: 'pen',
        source: 'target = mesh(name="Sketch", draw=' + nested(drawing) + ')',
      },
    ])
  const change = create(draw)
  const item = readScene(change.state).items.get('pen')!
  expect(item.position).toEqual([2, 1, 4])
  expect(item.solid!.shape.editable!.vertices.map((v) => v.position)).toEqual([
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
  ])
  expect(() => create([{op: 'join'}])).toThrow()
})
test('sketch on a custom plane only accepts geometry and typed operation parameters', () => {
  const input = {
    origin: {x: 4, y: 2, z: 3, rotation: {x: 1, y: 0, z: 0}},
    size: {width: 1, height: 2, depth: 1},
  }
  const create = (profile: unknown) =>
    applySharedEdits(domainFixture(), [
      {
        uid: 'sketch',
        source: 'target = mesh(name="Sketch", profile=' + nested(profile) + ')',
      },
    ])
  const item = readScene(create(input).state).items.get('sketch')!
  expect(item.position).toEqual([4, 2, 3])
  expect(item.props.rotation).toEqual(input.origin.rotation)
  expect(item.solid!.size).toEqual(input.size)
  expect(() =>
    create({...input, operation: {kind: 'recipe', code: 'invalid'}}),
  ).toThrow()
})

test('a constraint on another constrained object reads transitive live inputs and refuses cycles', () => {
  const attach = (uid: string, relativeTo: string) =>
    edit(
      uid,
      'modeling(' +
        nested([
          {
            op: 'append',
            modifier: {
              id: 'op1',
              kind: 'constraint',
              enabled: true,
              mode: 'above',
              axis: 'Y',
              gap: 1,
              relativeTo,
            },
          },
        ]) +
        ')',
    )
  const first = applySharedEdits(domainFixture(), [attach('lamp', 'wall')])
  const second = applySharedEdits(first.state, [attach('box', 'lamp')])
  expect(second.reads).toEqual(
    expect.arrayContaining([
      'mesh:embedded:lamp',
      'mesh:embedded:wall',
      'transform:wall',
    ]),
  )
  expect(() =>
    applySharedEdits(second.state, [attach('wall', 'box')]),
  ).toThrow()
})

test('a large point drawing is validated and evaluated as a single topology generation', () => {
  const commands = Array.from({length: 512}, (_, i) => ({
    op: 'createVertex',
    position: [i / 512, 0, 0],
  }))
  const run = (drawing: unknown) =>
    applySharedEdits(domainFixture(), [
      {
        uid: 'curve',
        source: 'target = mesh(name="Curve", draw=' + nested(drawing) + ')',
      },
    ])
  const shape = readScene(run(commands).state).items.get('curve')!.solid!.shape
  expect(shape.editable?.generation).toBe(1)
  expect(shape.editable?.vertices).toHaveLength(512)
  expect(() =>
    run([...commands, {op: 'createVertex', position: [1, 2]}]),
  ).toThrow()
})

test('join rejects a resource alias that is still used by a different placement', () => {
  const state = domainFixture()
  const index = readScene(state)
  index.items.get('wall')!.entry.procedural!.resourceId = 'embedded:lamp'
  index.objects.Placements.list = JSON.stringify(index.entries)
  expect(() =>
    applySharedEdits(state, [
      edit('box', 'joinMeshes(' + nested(['lamp']) + ')'),
    ]),
  ).toThrow()
  expect(readScene(state).items.get('wall')!.mesh).toBe('embedded:lamp')
})
