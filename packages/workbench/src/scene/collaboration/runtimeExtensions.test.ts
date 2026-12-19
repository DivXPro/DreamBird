import {createSharedAuthority} from './authority'
import {domainFixture} from './domainFixture'
import {applySharedEdits} from './domain'
import {
  RuntimeRegistry,
  createRuntimeRegistry,
  listRuntime,
  runtimeCatalog,
  sampleRuntime,
  readRuntimePlayback,
  type RuntimeManifest,
} from './runtimeExtensions'
import type {SharedActor, SharedResult, SharedIntent} from './shared'

const run = {
  action: 'run',
  extension: 'wind',
  version: '1.0.0',
  target: 'box',
  inputs: {amplitude: 2, frequency: 1},
  seed: 7,
  start: 0,
  end: 1,
  fps: 4,
}
const edit = (payload: unknown) => ({
  uid: 'runtime:demo',
  source:
    'target | runtime_extension(' +
    JSON.stringify(JSON.stringify(payload)) +
    ')',
})
const spec: RuntimeManifest = {
  ...runtimeCatalog()[0],
  mode: 'authoritative',
  id: 'host',
}
const grant = {reads: ['transform'], writes: ['transform'], targets: ['box']}
const actor: SharedActor = {
  scene: 'stage',
  id: 'user',
  session: 'a',
  type: 'human',
}
function ok(result: SharedResult) {
  if (!result.ok) throw new Error(result.code + ' ' + result.message)
  return result
}
function setup(runtime = createRuntimeRegistry()) {
  const options = {
    scene: 'stage',
    now: () => 1,
    state: domainFixture(),
    ttl: 50,
    domainContext: {runtime},
  }
  let authority = createSharedAuthority(options)
  const state = () => authority.record().state
  function acquire(intent: SharedIntent, user = actor) {
    const {revision, incarnation} = authority.record()
    return authority.handle(user, {
      kind: 'acquire',
      base: revision,
      incarnation,
      intent,
    })
  }
  function commit(intent: SharedIntent) {
    const {id, fence} = ok(acquire(intent)).lease!
    const request = {
      kind: 'commit' as const,
      id,
      fence,
      requestId: String(fence),
    }
    ok(authority.handle(actor, request))
    return () => ok(authority.handle(actor, request))
  }
  return {
    acquire,
    state,
    send: (payload: unknown) => commit({kind: 'edit', edits: [edit(payload)]}),
    undo: () => commit({kind: 'undo'}),
    redo: () => commit({kind: 'redo'}),
    restart: () => {
      authority = createSharedAuthority({
        ...options,
        restore: authority.record(),
      })
    },
  }
}
test('record, seek, pause and bake a deterministic channel with exact native history', () => {
  const s = setup()
  const initial = s.state()
  s.send(run)
  const recorded = s.state()
  const r = listRuntime(recorded)[0]
  expect(sampleRuntime(r, 0.125)).toBeCloseTo(1)
  expect(sampleRuntime(r, 0.75)).toBeCloseTo(-2)
  expect(sampleRuntime(r, 0.25)).toBeCloseTo(2)
  expect(sampleRuntime(r, 1.1)).toBeUndefined()
  s.send({action: 'pause'})
  expect(listRuntime(s.state())[0].enabled).toBe(false)
  s.send({action: 'replay'})
  s.send({action: 'bake'})
  const baked = s.state()
  expect(listRuntime(baked)[0].baked).toBe(true)
  expect(
    (baked as typeof initial & ReturnType<typeof domainFixture>).sheetsById
      .Scene.sequence.tracksByObject,
  ).toMatchObject({
    Box: {
      trackData: {
        'curve-position.x': {
          keyframes: {byId: {'runtime-demo-1': {position: 0.25, value: 2}}},
        },
      },
    },
  })
  s.undo()
  expect(s.state()).toEqual(recorded)
  s.redo()
  expect(s.state()).toEqual(baked)
  s.undo()
  s.undo()
  s.undo()
  s.undo()
  expect(s.state()).toEqual(initial)
})
test('trusted adapter runs once after permission checks, recorded redo survives restart and uninstall', () => {
  const runtime = new RuntimeRegistry()
  const adapter = jest.fn(({times, base}) => {
    expect(Object.isFrozen(times)).toBe(true)
    expect(base).toBe(0)
    return [4, 5, 6, 7, 8]
  })
  runtime.registerHost(spec, adapter, grant)
  const s = setup(runtime)
  const payload = {...run, extension: 'host'}
  expect(
    s.acquire(
      {kind: 'edit', edits: [edit(payload)]},
      {
        ...actor,
        type: 'agent',
        delegation: {
          from: 'owner',
          maxEdits: 1,
          expires: 9,
          operations: ['runtime_extension'],
          resources: ['runtime:demo'],
        },
      },
    ),
  ).toMatchObject({ok: false, code: 'DENIED'})
  expect(adapter).not.toHaveBeenCalled()
  const retry = s.send(payload)
  retry()
  const recorded = s.state()
  expect(adapter).toHaveBeenCalledTimes(1)
  runtime.unregister('host', '1.0.0')
  s.restart()
  s.undo()
  s.redo()
  expect(s.state()).toEqual(recorded)
  const record = listRuntime(recorded, {runtime})[0]
  expect(record.missing).toBe(true)
  expect(sampleRuntime(record, 0.375)).toBe(5.5)
  s.send({action: 'bake'})
  expect(adapter).toHaveBeenCalledTimes(1)
})
test('version pinning, numeric VM limits, target grants, isolated input and output schemas', () => {
  const runtime = new RuntimeRegistry()
  const m = {...spec, mode: 'deterministic' as const}
  runtime.register(m, ['random'], grant)
  runtime.register({...m, version: '2.0.0'}, [3], grant)
  expect(() => runtime.register(m, [2], grant)).toThrow()
  expect(() =>
    runtime.register({...m, id: 'bad'}, ['fetch' as 'base'], grant),
  ).toThrow()
  expect(() =>
    runtime.register({...m, id: 'bad'}, [2], {...grant, writes: []}),
  ).toThrow()
  const apply = (p: object) =>
    applySharedEdits(
      domainFixture(),
      [edit({...run, extension: 'host', ...p})],
      {runtime},
    )
  const result = apply({})
  expect(apply({}).state).toEqual(result.state)
  for (const p of [
    {target: 'lamp'},
    {version: '3.0.0'},
    {inputs: {amplitude: 1, frequency: 1, extra: 'bad'}},
    {inputs: {amplitude: 999, frequency: 2}},
    {end: 8, fps: 120},
    {action: 'restore', record: {}},
  ])
    expect(() => apply(p)).toThrow()
  expect(readRuntimePlayback('[{}]')).toEqual([])
})
test('host output failures are atomic and visual-only samples never write native keys', () => {
  const runtime = createRuntimeRegistry()
  runtime.registerHost(spec, () => [0, 1, NaN, 2, 3], grant)
  const s = setup(runtime)
  const initial = s.state()
  expect(() => s.send({...run, extension: 'host'})).toThrow()
  expect(s.state()).toEqual(initial)
  const visual = applySharedEdits(initial, [edit({...run, extension: 'sway'})])
  expect(visual.writes).toEqual(['runtime:demo'])
  expect(() =>
    applySharedEdits(visual.state, [edit({action: 'bake'})]),
  ).toThrow()
})

test('live runtime locks its property and target, releasing them on pause', () => {
  const initial = domainFixture()
  const drive = applySharedEdits(initial, [edit(run)]).state
  const native = {
    uid: 'box',
    source: 'target | transform_key("add_key","position.x","new",0,4)',
  }
  const remove = {uid: 'box', source: 'target | delete()'}
  const move = {uid: 'box', source: 'target | position(4,0,0)'}
  for (const e of [native, remove, move, {...edit(run), uid: 'runtime:other'}])
    expect(() => applySharedEdits(drive, [e])).toThrow()
  const paused = applySharedEdits(drive, [edit({action: 'pause'})]).state
  expect(() => applySharedEdits(paused, [remove])).not.toThrow()
  const keyed = applySharedEdits(paused, [native]).state
  expect(() => applySharedEdits(keyed, [edit({action: 'replay'})])).toThrow()
  expect(() =>
    applySharedEdits(applySharedEdits(initial, [native]).state, [edit(run)]),
  ).toThrow()
})
