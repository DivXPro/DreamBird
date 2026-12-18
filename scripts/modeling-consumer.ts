// Copied to an independent Vite project by check-modeling-package.mjs.
import {
  createRemoteScene,
  createSharedAuthority,
  createHeadlessSession,
} from '@dreamerbird/workbench/collaboration'
import {
  createLocalSceneSync,
  createLocalCoediting,
  createLocalJournal,
  loadSceneSyncState,
  mountWorkbench,
  WORKBENCH_VERSION,
  type WorkbenchApi,
  type WorkbenchDesktopOptions,
  type ModelingConfig,
} from '@dreamerbird/workbench'

const mode = location.search.slice(1)
const host = {saveScene() {}, sceneClosed() {}, saveExport() {}}
const config: ModelingConfig = {enabled: mode !== 'off'}
const options: WorkbenchDesktopOptions = {
  scene: {includeDemoModel: false},
  assets: {includeBuiltinPoses: false},
  storage: {namespace: 'modeling-smoke'},
}
// An existing host omits the entire modeling option.
if (mode !== 'legacy') options.modeling = config

async function run() {
  const desk = mountWorkbench(document.getElementById('root')!, host, options)
  const saved = sessionStorage.getItem('scene')
  await desk.openScene({
    projectId: 'Consumer',
    initialState: saved ? JSON.parse(saved) : undefined,
  })
  const api: WorkbenchApi = desk.api!
  await api.ready
  const observer = await desk.openObserver('guest')
  observer.view.update({playhead: 1, selection: ['model:independent']})
  const original = observer.snapshot()
  const authority = createSharedAuthority({
    scene: 'consumer',
    state: original.state,
    now: Date.now,
    ttl: 5000,
  })
  const session = createHeadlessSession({
    transport: {
      async send(request) {
        return authority.handle(
          {scene: 'consumer', type: 'human', id: 'guest', session: 'browser'},
          request,
        )
      },
    },
  })
  await session.join()
  if (session.view().snapshot?.revision !== 0)
    throw new Error('Resource protocol unavailable')
  await session.close()
  const remote = createRemoteScene({
    url: '/scene',
    initial: {state: original.state, revision: 1},
    isBusy: () => false,
    apply: () => {
      throw new Error('Unexpected update')
    },
    onChange: () => {},
    pollMs: 0,
    fetch: async () =>
      Response.json({
        scene: {state: original.state, revision: 1},
        collaboration: true,
      }),
  })
  await remote.refresh()
  if (remote.status().phase !== 'ready')
    throw new Error('Remote client unavailable')
  remote.close()
  const local = createLocalSceneSync(original.state, 'editor')
  const sync = await loadSceneSyncState(local.adapter)
  await sync.onStateChange(original.state)
  const receipt = local.history()[0]?.receipt
  if (
    receipt?.status !== 'COMMITTED' ||
    local.receipt(receipt.commitId)?.status !== 'COMMITTED' ||
    observer.snapshot().revision !== original.revision
  )
    throw new Error('Local observation and commit receipts disagree')
  local.dispose()
  const key = 'consumer-journal'
  sessionStorage.removeItem(key)
  const shared = createLocalCoediting({
    actorId: 'user',
    ...createLocalJournal(sessionStorage, key, undefined),
  })
  await shared.state.onStateChange(original.state)
  const reader = shared.openAgent('assistant', {
    isUserEditing: () => true,
    applySceneState() {
      throw new Error('Unexpected write')
    },
    getCommittedSceneState: () => original.state,
  })
  if (
    reader.observe().revision !== 1 ||
    !reader.capabilities().includes('pipe.position') ||
    createLocalJournal(sessionStorage, key, undefined).initial === undefined
  )
    throw new Error('Missing persisted scene or delegated capability')
  reader.close()
  shared.dispose()
  sessionStorage.removeItem(key)
  observer.close()
  const context = await api.context.inspect()
  if (context.busy || context.mode !== 'object')
    throw new Error(
      'Unexpected context on fresh mount: ' + JSON.stringify(context),
    )
  const {modeling, jobs, assets} = api
  const {version, readOnlyReason} = await modeling.capabilities()
  const info = {version, readOnlyReason, workbench: WORKBENCH_VERSION}
  if (mode === 'legacy') return info
  if (mode === 'create') {
    const {objectId} = await modeling.create({
      base: {
        kind: 'box',
        id: 'box',
        anchor: 'bottomCenter',
        size: [4, 3, 0.25],
      },
    })
    const {stats, inputHash} = await modeling.inspect({objectId})
    const ticket = await modeling.bakeAsset({
      objectId,
      frame: 0,
      name: 'Wall backup',
    })
    let status = await jobs.get(ticket)
    while (status.state === 'running') {
      await new Promise((resolve) => setTimeout(resolve, 40))
      status = await jobs.get(ticket)
    }
    if (status.state !== 'succeeded') throw Error(JSON.stringify(status))
    const {assetId} = status.result as {assetId: string}
    const entry = await assets.get({assetId})
    sessionStorage.setItem('asset', assetId)
    sessionStorage.setItem('id', objectId)
    sessionStorage.setItem(
      'scene',
      JSON.stringify(await desk.getCommittedSceneState()),
    )
    return {...info, stats, inputHash, assetKind: entry.kind}
  }
  const objectId = sessionStorage.getItem('id') as `model:${string}`
  const backup = await assets.get({assetId: sessionStorage.getItem('asset')!})
  // The API is ready before saved placements finish mounting. Wait only
  // for that transient state, keeping geometry failures observable.
  const inspect = async () => {
    const deadline = Date.now() + 20000
    while (true) {
      try {
        return await modeling.inspect({objectId})
      } catch (error) {
        if (
          (error as {code?: string}).code !== 'OBJECT_NOT_FOUND' ||
          Date.now() >= deadline
        )
          throw error
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    }
  }
  if (mode === 'failed') {
    const code = await inspect().then(
      () => 'unexpected',
      (error) => error.code,
    )
    return {
      ...info,
      code,
      assetKind: backup.kind,
      retained: JSON.stringify(await desk.getCommittedSceneState()).includes(
        'solid-v1',
      ),
    }
  }
  const {revision, inputHash, stats} = await inspect()
  const edit = await modeling
    .apply({
      objectId,
      expectedRevision: revision,
      expectedInputHash: inputHash,
      ops: [{op: 'setParam', id: 'box', field: 'height', value: 5}],
    })
    .then(
      () => 'edited',
      (error) => error.code,
    )
  const result = await modeling.inspect({objectId})
  return {
    ...info,
    inputHash,
    stats,
    edit,
    assetKind: backup.kind,
    height: result.base.kind === 'box' && result.base.size[1],
  }
}
Object.assign(window, {probe: run()})
