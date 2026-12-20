import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {BoxGeometry, Mesh, Matrix4, Vector3} from 'three'
import {
  createLocalEditBus,
  createSharedAuthority,
  createHeadlessSession,
  configureSharedModeling,
  describeSpatialScene,
  dispatchSpatialProposal,
  sharedTargets,
  createSharedEditBus,
  createLocalEditClient,
} from '../../collaboration/protocol'
import type {
  SharedActor,
  SharedRequest,
  SharedSnapshot,
} from '../../collaboration/shared'
import {domainFixture} from '../../collaboration/domainFixture'
import {
  assertFresh,
  captureSharedSpatialSnapshot,
  createSpatialProposal,
  createSpatialIndex,
  createPlacementSolver,
  dependencies,
  createSpatialQuery,
} from '../index'

const scene = 'stage'
const settings = {scene, actorId: 'alice'}
const bytes = readFileSync(join(__dirname, '../../modeling/kernel.wasm'))
configureSharedModeling(new WebAssembly.Instance(new WebAssembly.Module(bytes)))
function state() {
  const value = domainFixture()
  const objects = value.sheetsById.Scene.staticOverrides.byObject
  const entries = JSON.parse(String(objects.Placements.list))
  objects.Placements.list = JSON.stringify(entries.slice(0, 5))
  delete objects.Actor
  delete objects.Film
  return value
}
function capture(snapshot: SharedSnapshot) {
  return captureSharedSpatialSnapshot(describeSpatialScene(snapshot))
}
function proposal(snapshot: SharedSnapshot) {
  const input = capture(snapshot)
  const index = createSpatialIndex(input.snapshot)
  try {
    const result = createPlacementSolver(index).dropToGround('box', {
      supportId: 'lamp',
      world: new Matrix4().makeTranslation(2, 5, 0),
    })
    expect(result.status).toBe('placed')
    return createSpatialProposal(input, result)
  } finally {
    index.dispose()
  }
}
test('WASM 实体、共享几何、缺失动态姿势与稳定身份', () => {
  const bus = createLocalEditBus({...settings, state: state()})
  const a = capture(bus.snapshot()),
    b = capture(bus.snapshot())
  expect(dependencies(a.snapshot)).toEqual(dependencies(b.snapshot))
  const panels = a.snapshot.objects.filter((o) =>
    o.ancestors.some((id) => id.startsWith('panel')),
  )
  expect(panels).toHaveLength(2)
  expect(panels[0].geometry).toBe(panels[1].geometry)
  expect(panels[0].geometryId).toBe(panels[1].geometryId)
  expect(panels[0].id).not.toBe(panels[1].id)
  const dynamic = createLocalEditBus({
    ...settings,
    state: domainFixture(),
  }).snapshot()
  expect(() => capture(dynamic)).toThrow(
    expect.objectContaining({code: 'UNSUPPORTED_GEOMETRY'}),
  )
  const mesh = new Mesh(new BoxGeometry())
  const evaluated = captureSharedSpatialSnapshot(
    describeSpatialScene(dynamic),
    {
      time: 1,
      resolve: (item) =>
        item.dynamic
          ? {
              content: mesh,
              revision: 'v1',
              local: new Matrix4().makeTranslation(12, 0, 0),
            }
          : undefined,
    },
  )
  expect(mesh.parent).toBeNull()
  expect(
    createSpatialQuery(createSpatialIndex(evaluated.snapshot))
      .getCombinedBounds(['actor'])
      .getCenter(new Vector3()).x,
  ).toBe(12)
})
test('本地方案预检、写入、过期、持久化重开及个人历史', async () => {
  const bus = createLocalEditBus({...settings, state: state()})
  const plan = proposal(bus.snapshot())
  expect(await dispatchSpatialProposal(bus, plan, 'preflight')).toMatchObject({
    ok: true,
  })
  expect(bus.snapshot().revision).toBe(0)
  expect(await dispatchSpatialProposal(bus, plan, 'submit')).toMatchObject({
    ok: true,
    receipt: {revision: 1},
  })
  expect(await dispatchSpatialProposal(bus, plan, 'submit')).toMatchObject({
    code: 'CONFLICT',
  })
  const restored = createLocalEditBus({
    ...settings,
    state: undefined,
    restore: bus.record(),
  })
  expect((await restored.undo()).ok).toBe(true)
  expect(
    sharedTargets(restored.snapshot().state).find((t) => t.uid === 'box')
      ?.position,
  ).toEqual([0, 0, 0])
  expect((await restored.redo()).ok).toBe(true)
  const client = createLocalEditClient({...settings, state: state()})
  try {
    const local = createSharedEditBus(client)
    expect(
      (
        await dispatchSpatialProposal(
          local,
          proposal(local.snapshot()!),
          'begin',
        )
      ).ok,
    ).toBe(true)
    expect((await local.commit()).ok).toBe(true)
  } finally {
    await client.close()
  }
})
test('双会话在租约后移动无关环境，拒绝旧方案，普通编辑仍可并行', async () => {
  const authority = createSharedAuthority({
    scene,
    state: state(),
    now: Date.now,
    ttl: 30000,
  })
  const connect = (id: string, grant?: string[]) => {
    const actor: SharedActor = {
      scene,
      id,
      session: id,
      type: grant ? 'agent' : 'human',
      ...(grant && {
        delegation: {
          from: 'alice',
          operations: grant,
          resources: ['*'],
          maxEdits: 8,
          expires: Date.now() + 60000,
        },
      }),
    }
    return createHeadlessSession({
      transport: {
        async send(request: SharedRequest) {
          return authority.handle(actor, structuredClone(request))
        },
      },
    })
  }
  const a = connect('a'),
    b = connect('b'),
    agent = connect('bot', ['rotate'])
  try {
    for (const joined of await Promise.all([a.join(), b.join(), agent.join()]))
      expect(joined).toMatchObject({ok: true})
    const plan = proposal(a.snapshot()!)
    expect(await dispatchSpatialProposal(agent, plan, 'submit')).toMatchObject({
      code: 'DENIED',
    })
    expect(await dispatchSpatialProposal(a, plan, 'begin')).toMatchObject({
      ok: true,
    })
    expect(
      await b.pipe({uid: 'wall', base: 0, source: 'target | position(10,0,0)'}),
    ).toMatchObject({ok: true})
    expect(await a.commit()).toMatchObject({code: 'CONFLICT'})
    expect(await dispatchSpatialProposal(a, plan, 'preflight')).toMatchObject({
      code: 'CONFLICT',
    })
    expect(await dispatchSpatialProposal(a, plan, 'submit')).toMatchObject({
      code: 'CONFLICT',
    })
    expect(
      (await a.pipe({uid: 'box', base: 0, source: 'target | position(0,1,0)'}))
        .ok,
    ).toBe(true)
    await a.refresh()
    const fresh = proposal(a.snapshot()!)
    expect(
      await dispatchSpatialProposal(
        a,
        {...fresh, cursor: {...fresh.cursor, incarnation: 'other'}},
        'submit',
      ),
    ).toMatchObject({code: 'CONFLICT'})
    expect((await dispatchSpatialProposal(a, fresh, 'submit')).ok).toBe(true)
    expect(authority.record().revision).toBe(3)
  } finally {
    await Promise.all([a.close(), b.close(), agent.close()])
  }
})

test('批量方案原子写入、版本隔离、非法输入及单次撤销', async () => {
  const bus = createLocalEditBus({...settings, state: state()})
  const before = bus.snapshot()
  const input = capture(before)
  const refs = dependencies(input.snapshot)
  const plans = [
    {objectId: 'box', world: new Matrix4().makeTranslation(1, 5, 0)},
    {objectId: 'lamp', world: new Matrix4().makeTranslation(3, 5, 0)},
  ]
  const suggestion = {status: 'COMPLETE', plans, dependencies: refs}
  const plan = createSpatialProposal(input, suggestion)
  expect(() =>
    createSpatialProposal(input, {...suggestion, status: 'PARTIAL'}),
  ).toThrow(expect.objectContaining({code: 'NO_SOLUTION'}))
  expect(() =>
    createSpatialProposal(input, {
      ...suggestion,
      plans: Array(1025).fill(plans[0]),
    }),
  ).toThrow(expect.objectContaining({code: 'BUDGET_EXCEEDED'}))
  expect(() =>
    createSpatialProposal(input, {
      ...suggestion,
      plans: [{objectId: 'lamp', world: new Matrix4().makeScale(-1, 1, 1)}],
    }),
  ).toThrow(expect.objectContaining({code: 'INVALID_TRANSFORM'}))
  expect(
    await dispatchSpatialProposal(
      bus,
      {...plan, cursor: {...plan.cursor, incarnation: 'replaced'}},
      'submit',
    ),
  ).toMatchObject({code: 'CONFLICT'})
  expect(
    await dispatchSpatialProposal(
      bus,
      {...plan, transforms: [{uid: 'box', props: {position: {x: NaN}}}]},
      'submit',
    ),
  ).toMatchObject({code: 'INVALID'})
  expect(bus.snapshot()).toEqual(before)
  expect(await dispatchSpatialProposal(bus, plan, 'submit')).toMatchObject({
    ok: true,
    receipt: {revision: 1, writes: ['transform:box', 'transform:lamp']},
  })
  expect(() =>
    createSpatialProposal(capture(bus.snapshot()), suggestion),
  ).toThrow(expect.objectContaining({code: 'STALE_SNAPSHOT'}))
  expect((await bus.undo()).ok).toBe(true)
  expect(sharedTargets(bus.snapshot().state)).toEqual(
    sharedTargets(before.state),
  )
})
test('父子对象同时移动时从建议父矩阵反解局部变换', () => {
  const description = describeSpatialScene(
    createLocalEditBus({...settings, state: state()}).snapshot(),
  )
  description.items.find((i) => i.uid === 'lamp')!.parent = 'box'
  const input = captureSharedSpatialSnapshot(description)
  const plan = createSpatialProposal(input, {
    status: 'COMPLETE',
    dependencies: dependencies(input.snapshot),
    plans: [
      {objectId: 'box', world: new Matrix4().makeTranslation(2, 3, 4)},
      {objectId: 'lamp', world: new Matrix4().makeTranslation(6, 3, 4)},
    ],
  })
  expect(plan.transforms.find((t) => t.uid === 'lamp')?.props).toEqual({
    position: {x: 4},
  })
  const controller = new AbortController()
  controller.abort()
  expect(() =>
    captureSharedSpatialSnapshot(description, {signal: controller.signal}),
  ).toThrow(expect.objectContaining({code: 'ABORTED'}))
})

test('同一权威修订下，宿主替换外部资源会使提案失效', () => {
  const description = describeSpatialScene(
    createLocalEditBus({...settings, state: state()}).snapshot(),
  )
  const mesh = new Mesh(new BoxGeometry())
  const load = (revision: string) =>
    captureSharedSpatialSnapshot(description, {
      resolve: (item) =>
        item.uid === 'lamp' ? {content: mesh, revision} : undefined,
    })
  const input = load('chair-v1')
  const plan = createSpatialProposal(input, {
    status: 'placed',
    dependencies: dependencies(input.snapshot),
    objectId: 'box',
    world: new Matrix4().makeTranslation(0, 5, 0),
  })
  assertFresh(plan.dependencies, load('chair-v1').snapshot)
  expect(() =>
    assertFresh(plan.dependencies, load('chair-v2').snapshot),
  ).toThrow(expect.objectContaining({code: 'STALE_SNAPSHOT'}))
})
test('外部引用、播放时间、几何更新和姿势在提交时复核，失效不写历史', async () => {
  const bus = createLocalEditBus({...settings, state: state()})
  const mesh = new Mesh(new BoxGeometry())
  let revision = 'v1',
    time = 0,
    available = true
  const read = () =>
    captureSharedSpatialSnapshot(describeSpatialScene(bus.snapshot()), {
      readTime: () => time,
      resolve: (item) => {
        if (item.uid !== 'lamp') return
        if (!available) throw new Error('Asset unavailable')
        return {content: mesh, revision}
      },
    })
  const input = read()
  const plan = createSpatialProposal(input, {
    status: 'placed',
    dependencies: dependencies(input.snapshot),
    objectId: 'box',
    world: new Matrix4().makeTranslation(0, 5, 0),
  })
  const initial = bus.record()
  expect((await dispatchSpatialProposal(bus, plan, 'preflight')).ok).toBe(true)
  revision = 'v2'
  expect(await dispatchSpatialProposal(bus, plan, 'submit')).toMatchObject({
    code: 'CONFLICT',
  })
  revision = 'v1'
  expect((await dispatchSpatialProposal(bus, plan, 'begin')).ok).toBe(true)
  time = 1
  expect(await bus.commit()).toMatchObject({code: 'CONFLICT'})
  time = 0
  available = false
  expect(await dispatchSpatialProposal(bus, plan, 'preflight')).toMatchObject({
    code: 'CONFLICT',
  })
  available = true
  expect(
    await dispatchSpatialProposal(
      bus,
      JSON.parse(JSON.stringify(plan)),
      'submit',
    ),
  ).toMatchObject({code: 'CONFLICT'})
  mesh.position.x = 3
  expect(await dispatchSpatialProposal(bus, plan, 'begin')).toMatchObject({
    code: 'CONFLICT',
  })
  mesh.position.x = 0
  mesh.geometry.attributes.position.needsUpdate = true
  expect(await dispatchSpatialProposal(bus, plan, 'submit')).toMatchObject({
    code: 'CONFLICT',
  })
  expect(bus.record()).toEqual(initial)
})
test('本地异步存储重试前资源变化会使草稿失效', async () => {
  let revision = 'one',
    attempts = 0
  const bus = createLocalEditBus({
    ...settings,
    state: state(),
    spatialRevision: () => revision,
    persistAsync: async () => {
      attempts++
      throw new Error('disk unavailable')
    },
  })
  const input = captureSharedSpatialSnapshot(
    describeSpatialScene(bus.snapshot()),
    {spatialRevision: revision},
  )
  const plan = createSpatialProposal(input, {
    status: 'placed',
    dependencies: dependencies(input.snapshot),
    objectId: 'box',
    world: new Matrix4().makeTranslation(0, 5, 0),
  })
  expect(await dispatchSpatialProposal(bus, plan, 'submit')).toMatchObject({
    code: 'OFFLINE',
  })
  revision = 'two'
  expect(await bus.retry()).toMatchObject({code: 'CONFLICT'})
  expect(attempts).toBe(1)
  expect(bus.snapshot().revision).toBe(0)
})
