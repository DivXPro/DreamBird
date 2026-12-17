import {boxDocument} from '../modeling/document'
import {createLocalCoediting} from './coediting'

type Options = Parameters<typeof createLocalCoediting>[0]
type Entry = Parameters<Options['persist']>[0]

function scene(x = 0) {
  const list = JSON.stringify([
    {
      key: 'Box',
      position: {x: 0, y: 0, z: 0},
      procedural: {schema: 1, uid: 'box'},
    },
  ])
  const byObject = {
    Placements: {list},
    Box: {modelingDocument: boxDocument, position: {x, y: 0, z: 0}},
  }
  return {
    definitionVersion: '0.4.0',
    revisionHistory: [],
    sheetsById: {Scene: {staticOverrides: {byObject}}},
  }
}

function fixture(prepare?: Options['prepare']) {
  const saved: Entry[] = []
  function save(entry: Entry) {
    saved.push(entry)
    return 'COMMITTED' as const
  }
  const persist = jest.fn<ReturnType<Options['persist']>, [Entry]>(save)
  const lookup = jest.fn(
    (sessionId: string, commitId: string) =>
      saved.find((e) => e.sessionId === sessionId && e.commitId === commitId)
        ?.receipt,
  )
  const local = createLocalCoediting({
    initial: scene(),
    actorId: 'user',
    prepare,
    persist,
    lookup,
  })
  let live: unknown = local.state.initialState
  const handle = {
    isUserEditing: jest.fn(() => false),
    applySceneState: jest.fn((content: unknown) => {
      live = content
    }),
    getCommittedSceneState: jest.fn(() => live),
  }
  const agent = local.openAgent('assistant', handle)
  function edit(x: number) {
    live = scene(x)
    return local.state.onStateChange(live)
  }
  return {local, agent, handle, edit, persist, save, lookup}
}

const move = {
  commitId: 'move',
  uid: 'box',
  baseRevision: 0,
  position: [1, 0, 0] as [number, number, number],
}
const committed = {status: 'COMMITTED', commitId: 'move', revision: 1}

test('30 seconds of agent inference do not block user edits or let a stale move replace them', async () => {
  jest.useFakeTimers()
  try {
    const {agent, local, edit, handle} = fixture()
    const observed = agent.observe()
    expect(observed.targets).toMatchObject([{uid: 'box', position: [0, 0, 0]}])
    const inference = new Promise<void>((resolve) =>
      setTimeout(resolve, 30000),
    ).then(() => agent.move({...move, baseRevision: observed.revision}))

    jest.advanceTimersByTime(15000)
    await edit(5)
    await edit(7)
    expect(agent.observe()).toMatchObject({revision: 2, state: scene(7)})
    expect(observed.state).toEqual(scene())
    jest.advanceTimersByTime(15000)
    await expect(inference).resolves.toMatchObject({status: 'CONFLICT'})
    expect(handle.applySceneState).not.toHaveBeenCalled()
    expect(handle.getCommittedSceneState()).toEqual(scene(7))
    expect(local.history().map((e) => e.actor.actorId)).toEqual([
      'user',
      'user',
    ])

    const fresh = agent.observe()
    await expect(
      agent.move({...move, commitId: 'fresh', baseRevision: fresh.revision}),
    ).resolves.toMatchObject({status: 'COMMITTED', revision: 3})
    expect(local.history()[2]).toMatchObject({
      actor: {actorId: 'assistant', delegatorId: 'user'},
      before: scene(7),
      after: scene(1),
    })
    expect(handle.getCommittedSceneState()).toEqual(scene(1))
  } finally {
    jest.useRealTimers()
  }
})

test('a busy editor prevents even a current agent move from writing', async () => {
  const {agent, handle, persist} = fixture()
  handle.isUserEditing.mockReturnValue(true)
  await expect(agent.move(move)).resolves.toMatchObject({status: 'LOCKED'})
  expect(persist).not.toHaveBeenCalled()
  expect(handle.applySceneState).not.toHaveBeenCalled()
  handle.isUserEditing.mockReturnValue(false)
  await expect(agent.move(move)).resolves.toEqual(committed)
})

function barrier() {
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  return {ready, release}
}

test.each([
  ['edit', 'LOCKED'],
  ['unsaved change', 'LOCKED'],
  ['close', 'PERMISSION_DENIED'],
])(
  'rechecks access after prepare when %s happens while waiting',
  async (event, status) => {
    const entered = barrier()
    const resume = barrier()
    const {agent, handle, persist, local} = fixture(() => {
      entered.release()
      return resume.ready
    })
    const result = agent.move(move)
    await entered.ready
    if (event === 'edit') handle.isUserEditing.mockReturnValue(true)
    else if (event === 'unsaved change')
      handle.getCommittedSceneState.mockReturnValue(scene(4))
    else agent.close()
    resume.release()
    await expect(result).resolves.toMatchObject({status})
    expect(persist).not.toHaveBeenCalled()
    expect(handle.applySceneState).not.toHaveBeenCalled()
    expect(local.history()).toHaveLength(0)
  },
)

test('receipts are scoped to active sessions, even when the same actor reconnects', async () => {
  const {agent, local, handle} = fixture()
  await expect(agent.move(move)).resolves.toEqual(committed)
  agent.close()
  expect(() => agent.observe()).toThrow()
  expect(agent.receipt(move.commitId)).toMatchObject({
    status: 'PERMISSION_DENIED',
  })
  await expect(agent.move(move)).resolves.toMatchObject({
    status: 'PERMISSION_DENIED',
  })
  const next = local.openAgent('assistant', handle)
  expect(next.receipt(move.commitId)).toBeUndefined()
  expect(next.observe().revision).toBe(1)
})

test('concurrent duplicates and late retries share one receipt without replaying over newer edits', async () => {
  const {agent, handle, edit, persist} = fixture()
  await expect(
    Promise.all([agent.move(move), agent.move({...move})]),
  ).resolves.toEqual([committed, committed])
  await edit(9)
  await expect(agent.move(move)).resolves.toEqual(committed)
  await expect(
    agent.move({...move, position: [7, 0, 0]}),
  ).resolves.toMatchObject({status: 'REJECTED'})
  expect(agent.receipt(move.commitId)).toEqual(committed)
  expect(persist).toHaveBeenCalledTimes(2)
  expect(handle.applySceneState).toHaveBeenCalledTimes(1)
  expect(handle.getCommittedSceneState()).toEqual(scene(9))
})

test('a lost acknowledgement is recovered from the durable receipt', async () => {
  const {agent, persist, save, handle} = fixture()
  persist.mockImplementationOnce((entry) => {
    save(entry)
    throw new Error('ack lost')
  })
  await expect(agent.move(move)).resolves.toEqual(committed)
  expect(agent.receipt(move.commitId)).toEqual(committed)
  expect(persist).toHaveBeenCalledTimes(1)
  expect(handle.getCommittedSceneState()).toEqual(scene(1))
})

test('an unavailable receipt leaves the outcome unknown until retry confirms the original write', async () => {
  const {agent, persist, lookup, save, handle, local} = fixture()
  persist.mockImplementationOnce((entry) => {
    save(entry)
    lookup.mockImplementationOnce(() => {
      throw new Error('offline')
    })
    throw new Error('ack lost')
  })
  await expect(agent.move(move)).resolves.toMatchObject({status: 'UNKNOWN'})
  expect(handle.applySceneState).not.toHaveBeenCalled()
  await expect(agent.move(move)).resolves.toEqual(committed)
  expect(persist).toHaveBeenCalledTimes(1)
  expect(handle.applySceneState).toHaveBeenCalledTimes(1)
  expect(local.history()).toHaveLength(1)
})

test('failed persistence without a receipt never publishes a move or strands the editor', async () => {
  const {agent, persist, edit, handle} = fixture()
  persist.mockReturnValueOnce('REJECTED').mockImplementationOnce(() => {
    throw new Error('write failed')
  })
  for (const commitId of ['a', 'b']) {
    await expect(agent.move({...move, commitId})).resolves.toMatchObject({
      status: 'REJECTED',
    })
    expect(agent.receipt(commitId)).toBeUndefined()
  }
  expect(handle.applySceneState).not.toHaveBeenCalled()
  expect(agent.observe().revision).toBe(0)
  await edit(2)
  expect(agent.observe()).toMatchObject({revision: 1, state: scene(2)})
})

test('invalid identifiers, targets and positions fail before persistence', async () => {
  const {agent, persist, handle} = fixture()
  await expect(agent.move({...move, uid: 'missing'})).resolves.toMatchObject({
    status: 'INVALID_REFERENCE',
  })
  for (const fields of [
    {commitId: ' '},
    {baseRevision: -1},
    {baseRevision: 1.5},
    {position: [Number.NaN, 0, 0]},
    {position: [1, Infinity, 3]},
    {position: [1, 2]},
    {position: [0, '2', 3]},
  ]) {
    await expect(
      agent.move({...move, ...fields} as typeof move),
    ).resolves.toMatchObject({status: 'REJECTED'})
  }
  expect(persist).not.toHaveBeenCalled()
  expect(handle.applySceneState).not.toHaveBeenCalled()
})

test('a user can finish saving during prepare and invalidate the pending move', async () => {
  const entered = barrier()
  const resume = barrier()
  const {agent, handle, persist, edit} = fixture(() => {
    entered.release()
    return resume.ready
  })
  const result = agent.move(move)
  await entered.ready
  await edit(8)
  resume.release()
  await expect(result).resolves.toMatchObject({status: 'CONFLICT'})
  expect(persist).toHaveBeenCalledTimes(1)
  expect(handle.applySceneState).not.toHaveBeenCalled()
  expect(agent.observe()).toMatchObject({revision: 1, state: scene(8)})
})

test('pipe uses the same target, editor guard and idempotency key as a direct move', async () => {
  const {agent, handle, persist} = fixture()
  const command = {
    uid: 'box',
    commitId: 'move',
    baseRevision: 0,
    source: 'target | position(1, 0, 0)',
  }
  await expect(
    agent.pipe({...command, source: 'other | position(1, 0, 0)'}),
  ).resolves.toMatchObject({status: 'REJECTED'})
  handle.isUserEditing.mockReturnValueOnce(true)
  await expect(agent.pipe(command)).resolves.toMatchObject({status: 'LOCKED'})
  await expect(agent.pipe(command)).resolves.toEqual(committed)
  await expect(agent.move(move)).resolves.toEqual(committed)
  expect(persist).toHaveBeenCalledTimes(1)
  expect(handle.getCommittedSceneState()).toEqual(scene(1))
})

test('if the editor cannot apply a durable move, stale local saves must not overwrite it', async () => {
  const {agent, handle, persist, edit} = fixture()
  handle.applySceneState.mockImplementationOnce(() => {
    throw new Error('editor unavailable')
  })
  await expect(agent.move(move)).resolves.toMatchObject({status: 'UNKNOWN'})
  expect(agent.receipt(move.commitId)).toEqual(committed)
  await expect(edit(7)).rejects.toThrow()
  expect(persist).toHaveBeenCalledTimes(1)
  expect(agent.observe()).toMatchObject({revision: 1, state: scene(1)})
})

test('disconnect during uncertain storage requires reopening instead of trapping saves in the queue', async () => {
  const {agent, persist, lookup, local, edit, handle} = fixture()
  persist.mockImplementationOnce(() => {
    throw new Error('offline')
  })
  lookup.mockImplementationOnce(() => {
    throw new Error('offline')
  })
  await expect(agent.move(move)).resolves.toMatchObject({status: 'UNKNOWN'})
  expect(local.needsReload()).toBe(false)
  agent.close()
  expect(local.needsReload()).toBe(true)
  expect(() => local.openAgent('replacement', handle)).toThrow(/Reload/)
  await expect(edit(4)).rejects.toThrow(/Reload/)
  expect(persist).toHaveBeenCalledTimes(1)
})
