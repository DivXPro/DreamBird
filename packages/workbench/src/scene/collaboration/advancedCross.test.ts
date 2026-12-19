import {delegatedAdvanced} from '../agent/delegatedAdvanced'
import type {SharedClient} from './client'
import {createSharedAuthority} from './authority'
import {domainFixture} from './domainFixture'
import {RuntimeRegistry, runtimeCatalog} from './runtimeExtensions'
import type {SharedActor, SharedEdit} from './shared'
import type {SharedDomainContext} from './domainTexture'

const owner: SharedActor = {
  scene: 'studio',
  id: 'alice',
  session: 'human',
  type: 'human',
}
function agent(operation: string, resources: string[]): SharedActor {
  return {
    ...owner,
    type: 'agent',
    id: 'bot',
    session: 'robot',
    delegation: {
      from: owner.id,
      operations: [operation],
      resources,
      maxEdits: 1,
      expires: 100,
    },
  }
}
function edit(uid: string, operation: string, payload: object): SharedEdit {
  return {
    uid,
    source:
      'target | ' +
      operation +
      '(' +
      JSON.stringify(JSON.stringify(payload)) +
      ')',
  }
}

function setup(
  context: SharedDomainContext,
  persist?: (record: {revision: number}) => void,
) {
  let now = 1
  const state = {
    ...domainFixture(),
    assetFailures: {
      'geometry-panel': 'MISSING',
      'geometry-panelcopy': 'MISSING',
    },
  }
  const authority = createSharedAuthority({
    scene: owner.scene,
    now: () => now,
    ttl: 10,
    persist,
    state,
    domainContext: {models: new Set(['chair']), ...context},
  })
  const before = structuredClone(authority.record())
  function acquire(command: SharedEdit, user = owner) {
    return authority.handle(user, {
      kind: 'acquire',
      incarnation: before.incarnation,
      base: before.revision,
      intent: {kind: 'edit', edits: [command]},
    })
  }
  function reserve(command: SharedEdit, user = owner) {
    const result = acquire(command, user)
    if (!result.ok) throw new Error(result.message)
    const {id, fence} = result.lease!
    return () =>
      authority.handle(user, {kind: 'commit', id, fence, requestId: 'commit'})
  }
  return {
    record: authority.record,
    acquire,
    reserve,
    expire: () => {
      now = 20
    },
    unchanged: () => {
      const after = authority.record()
      expect(after.state).toEqual(before.state)
      expect(after.revision).toBe(before.revision)
      expect(after.histories).toEqual(before.histories)
      expect(after.requests).toEqual(before.requests)
      expect(after.audit).toEqual(before.audit)
      expect(after.versions).toEqual(before.versions)
    },
  }
}
const repair = edit('asset:geometry-panel', 'repair_asset', {
  action: 'history',
  revision: 3,
})
test('restricted grants cannot query recovery sources or probe private mapping versions via validation', () => {
  const assetRecovery = jest.fn()
  const s = setup({assetRecovery})
  expect(
    s.acquire(repair, agent('repair_asset', ['asset:geometry-panel'])),
  ).toMatchObject({ok: false, code: 'DENIED'})
  expect(assetRecovery).not.toHaveBeenCalled()
  const target = 'asset:model-' + 'a'.repeat(64)
  const mapping = edit(target, 'map_bones', {
    sourceId: 'pose-' + 'b'.repeat(64),
    version: 1,
    overrides: {},
  })
  expect(s.acquire(mapping, agent('map_bones', [target]))).toMatchObject({
    ok: false,
    code: 'DENIED',
  })
  s.unchanged()
})

test('losing one mesh alias between lease and commit preserves both quarantined owners', () => {
  const donor =
    domainFixture().sheetsById.Scene.staticOverrides.byObject.Box
      .modelingDocument
  let available = true
  const s = setup({
    assetRecovery: (id) =>
      available || id === 'geometry-panel' ? donor : undefined,
  })
  const commit = s.reserve(repair)
  available = false
  expect(commit()).toMatchObject({ok: false})
  s.unchanged()
})

test('host computation that outlives its lease cannot publish a recording or change asset quarantine', () => {
  const runtime = new RuntimeRegistry()
  const s = setup({runtime})
  const adapter = jest.fn(() => {
    s.expire()
    return [1, 2, 3]
  })
  runtime.registerHost(
    {...runtimeCatalog()[0], id: 'delayed', mode: 'authoritative'},
    adapter,
    {reads: ['transform'], writes: ['transform'], targets: ['box']},
  )
  const run = edit('runtime:slow', 'runtime_extension', {
    action: 'run',
    target: 'box',
    extension: 'delayed',
    version: '1.0.0',
    inputs: {amplitude: 1, frequency: 1},
    seed: 2,
    start: 0,
    end: 1,
    fps: 2,
  })
  const commit = s.reserve(run, agent('runtime_extension', ['*']))
  expect(adapter).not.toHaveBeenCalled()
  expect(commit()).toMatchObject({ok: false, code: 'EXPIRED'})
  expect(adapter).toHaveBeenCalledTimes(1)
  s.unchanged()
})

test('failed durable write leaves quarantine intact and retry publishes exactly one recovery receipt', () => {
  let offline = true
  const donor =
    domainFixture().sheetsById.Scene.staticOverrides.byObject.Box
      .modelingDocument
  const s = setup({assetRecovery: () => donor}, ({revision}) => {
    if (revision > 0 && offline) throw new Error('disk unavailable')
  })
  const commit = s.reserve(repair)
  expect(commit()).toMatchObject({ok: false, code: 'OFFLINE'})
  s.unchanged()
  offline = false
  const receipt = commit()
  expect(receipt).toMatchObject({ok: true})
  expect(commit()).toEqual(receipt)
  const after = s.record()
  expect(after.revision).toBe(1)
  expect(after.audit).toHaveLength(1)
  expect(after.state).toMatchObject({
    assetFailures: {},
    assetRepairs: {
      'geometry-panel': {attempt: 1, revision: 3, action: 'history'},
    },
    sheetsById: {
      Scene: {
        staticOverrides: {
          byObject: {
            Panel: {modelingDocument: donor},
            PanelCopy: {modelingDocument: donor},
          },
        },
      },
    },
  })
  expect((after.state as {assetFailures: object}).assetFailures).toEqual({})
})

test('delegated recording reads require the runtime, object, and sampled transform grants together', async () => {
  const s = setup({})
  const command = edit('runtime:wind', 'runtime_extension', {
    action: 'run',
    target: 'lamp',
    extension: 'wind',
    version: '1.0.0',
    inputs: {amplitude: 1, frequency: 1},
    seed: 2,
    start: 0,
    end: 1,
    fps: 2,
  })
  expect(s.reserve(command)()).toMatchObject({ok: true})
  const required = ['runtime:wind', 'object:lamp', 'transform:lamp']
  async function list(resources: string[]) {
    const grant = agent('runtime_extension', resources).delegation
    const client = {
      inspect: async () => ({ok: true}),
      view: () => ({status: {access: {grant}}}),
    } as unknown as SharedClient
    const api = delegatedAdvanced(client, s.record, jest.fn(), jest.fn())
    return api.runtimeExtensions.list({expectedRevision: 1})
  }
  for (const missing of required)
    expect(await list(required.filter((key) => key !== missing))).toEqual([])
  const rows = await list(required)
  expect(rows).toMatchObject([{target: 'lamp'}])
  expect(rows[0].samples[0].value).toBeCloseTo(2)
})
