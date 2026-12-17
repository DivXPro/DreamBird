import {boxDocument} from '../modeling/document'
import {createRemoteScene} from './remote'
import {moveStaticTarget} from './staticMove'

const uid = 'box'
const position: [number, number, number] = [1, 2, 3]
const entry = {
  key: 'Box',
  procedural: {schema: 1, uid},
  position: {x: 0, y: 0, z: 0},
}
const byObject = {
  Box: {modelingDocument: boxDocument},
  Placements: {list: JSON.stringify([entry])},
}
const state = {sheetsById: {Scene: {staticOverrides: {byObject}}}}
const moved = moveStaticTarget(state, uid, position)
const remote = moveStaticTarget(state, uid, [4, 5, 6])

function response(status: number, data: unknown = {}) {
  return {status, ok: status === 200, json: async () => data} as Response
}

function snapshot(
  revision: number,
  content: unknown = remote,
  collaboration = true,
) {
  return response(200, {scene: {revision, state: content}, collaboration})
}

function setup(pollMs = 0) {
  const request = jest.fn<Promise<Response>, [string, RequestInit]>()
  const apply = jest.fn()
  const isBusy = jest.fn(() => false)
  const onChange = jest.fn()
  const client = createRemoteScene({
    url: '/scene',
    initial: {state, revision: 3},
    isBusy,
    apply,
    onChange,
    fetch: request as typeof fetch,
    pollMs,
  })
  return {client, request, apply, onChange, isBusy}
}

test('only applies the acknowledged move once despite stale polls and self notifications', async () => {
  const {client, request, apply, onChange} = setup()
  expect(client.status().targets).toMatchObject([{uid, position: [0, 0, 0]}])
  request
    .mockResolvedValueOnce(response(200, {revision: 4}))
    .mockResolvedValueOnce(snapshot(4, moved))
    .mockResolvedValueOnce(snapshot(3))
  await client.move(uid, position)
  await client.refresh()
  await client.refresh()
  expect(request.mock.calls[0][0]).toBe('/scene/moves')
  const {body, headers, method} = request.mock.calls[0][1]
  expect(method).toBe('POST')
  expect(JSON.parse(String(body))).toEqual({
    sessionId: expect.any(String),
    uid,
    position,
  })
  expect(headers).toEqual({
    'If-Match': '"3"',
    'Content-Type': 'application/json',
    'Idempotency-Key': expect.any(String),
  })
  expect(apply).toHaveBeenCalledTimes(1)
  expect(apply).toHaveBeenCalledWith(moved)
  expect(onChange.mock.calls.map(([s]) => s.phase)).toEqual(['saving', 'ready'])
  expect(client.status()).toMatchObject({
    revision: 4,
    targets: [{uid, position}],
  })
})

test('reconnect resolves an uncertain write with its original body, key and revision before catch-up', async () => {
  const {client, request, apply} = setup()
  request
    .mockRejectedValueOnce(new Error('connection dropped'))
    .mockResolvedValueOnce(response(200, {revision: 4}))
    .mockResolvedValueOnce(snapshot(5))
  const input: [number, number, number] = [...position]
  await client.move(uid, input)
  input[0] = 99
  expect(client.status()).toMatchObject({
    phase: 'offline',
    draft: {uid, position},
  })
  await client.move(uid, input)
  expect(request).toHaveBeenCalledTimes(1)
  await client.refresh()
  const [first, retry, read] = request.mock.calls
  expect(retry[0]).toBe(first[0])
  expect(retry[1].headers).toEqual(first[1].headers)
  expect(retry[1].body).toEqual(first[1].body)
  expect(read[0]).toBe('/scene')
  expect(apply).toHaveBeenLastCalledWith(remote)
  expect(client.status()).toMatchObject({phase: 'ready', revision: 5})
  expect(client.status().draft).toBeUndefined()
})

test.each([
  [412, 'conflict'],
  [409, 'conflict'],
  [422, 'rejected'],
  [401, 'denied'],
  [403, 'denied'],
  [404, 'denied'],
])(
  'keeps a draft after %i without automatic resubmission or rebasing',
  async (code, phase) => {
    const {client, request, apply} = setup()
    request
      .mockResolvedValueOnce(response(Number(code)))
      .mockResolvedValueOnce(snapshot(5))
    await client.move(uid, position)
    await client.refresh()
    await client.retry()
    await client.move(uid, [8, 9, 10])
    expect(client.status()).toMatchObject({
      phase,
      revision: 3,
      draft: {uid, position},
    })
    expect(apply).not.toHaveBeenCalled()
    expect(request).toHaveBeenCalledTimes(1)
    await client.discard()
    expect(apply).toHaveBeenCalledWith(remote)
    expect(client.status().draft).toBeUndefined()
    expect(client.status().revision).toBe(5)
  },
)

test('does not overwrite active edits and submits only against the observed baseline', async () => {
  const {client, request, isBusy, apply} = setup()
  request
    .mockResolvedValueOnce(snapshot(4))
    .mockResolvedValueOnce(response(412))
  const refresh = client.refresh()
  isBusy.mockReturnValue(true)
  await refresh
  expect(client.status()).toMatchObject({phase: 'pending', revision: 3})
  isBusy.mockReturnValue(false)
  await client.move(uid, position)
  expect(request.mock.calls[1][1].headers).toMatchObject({'If-Match': '"3"'})
  expect(client.status().phase).toBe('conflict')
  expect(apply).not.toHaveBeenCalled()
})

test('discards an offline draft and stops submitting if collaboration was disabled', async () => {
  const {client, request} = setup()
  request
    .mockResolvedValueOnce(response(503))
    .mockResolvedValueOnce(snapshot(4, state, false))
  await client.move(uid, position)
  await client.discard()
  expect(client.status().phase).toBe('disabled')
  await client.move(uid, position)
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    '/scene/moves',
    '/scene',
  ])
})

test('a delayed background read cannot supersede a move and closing ignores late responses', async () => {
  const {client, request, apply, onChange} = setup()
  request
    .mockResolvedValueOnce(snapshot(4))
    .mockResolvedValueOnce(response(200, {revision: 4}))
  await Promise.all([
    client.refresh(),
    client.move(uid, position),
    client.refresh(),
  ])
  expect(apply.mock.calls).toEqual([[moved]])
  request.mockResolvedValueOnce(snapshot(6))
  const read = client.refresh()
  client.close()
  await read
  await client.refresh()
  expect(request.mock.calls[2][1].signal?.aborted).toBe(true)
  expect(apply.mock.calls).toEqual([[moved]])
  expect(onChange).toHaveBeenCalledTimes(2)
})

test('polling catches missed changes after a busy editor becomes idle and stops on close', async () => {
  jest.useFakeTimers()
  const {client, request, isBusy, apply} = setup(1000)
  try {
    isBusy.mockReturnValueOnce(true)
    request.mockResolvedValue(snapshot(8))
    await client.refresh()
    jest.advanceTimersByTime(1000)
    await Promise.resolve()
    await Promise.resolve()
    expect(apply.mock.calls).toEqual([[remote]])
    expect(client.status().revision).toBe(8)
    client.close()
    jest.advanceTimersByTime(3000)
    expect(request).toHaveBeenCalledTimes(2)
  } finally {
    client.close()
    jest.useRealTimers()
  }
})

test('stale explicit baselines and invalid local operations never reach the server', async () => {
  const {client, request} = setup()
  const result = client.move(uid, position, 2)
  expect(client.status()).toMatchObject({
    phase: 'conflict',
    draft: {uid, position},
  })
  await result
  await client.refresh()
  expect(request).not.toHaveBeenCalled()
  request.mockResolvedValueOnce(snapshot(3, state))
  await client.discard()
  await client.move('missing', position, 3)
  expect(client.status()).toMatchObject({
    phase: 'rejected',
    draft: {uid: 'missing', position},
  })
  expect(request).toHaveBeenCalledTimes(1)
})

test('an acknowledged move waits for local edits and ignores stale snapshots', async () => {
  const {client, request, apply, isBusy} = setup()
  request
    .mockResolvedValueOnce(response(200, {revision: 4}))
    .mockResolvedValueOnce(snapshot(3, state))
    .mockResolvedValueOnce(snapshot(4, moved))
  const save = client.move(uid, position)
  isBusy.mockReturnValue(true)
  await save
  expect(client.status()).toMatchObject({phase: 'pending', revision: 3})
  expect(client.status().draft).toBeUndefined()
  isBusy.mockReturnValue(false)
  await client.refresh()
  expect(apply).not.toHaveBeenCalled()
  await client.refresh()
  expect(apply.mock.calls).toEqual([[moved]])
})

test('a local apply failure after acknowledgement recovers with a read only', async () => {
  const {client, request, apply} = setup()
  request
    .mockResolvedValueOnce(response(200, {revision: 4}))
    .mockResolvedValueOnce(snapshot(5))
  apply.mockImplementationOnce(() => {
    throw new Error('editor unavailable')
  })
  await client.move(uid, position)
  expect(client.status()).toMatchObject({phase: 'offline', revision: 3})
  expect(client.status().draft).toBeUndefined()
  await client.retry()
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    '/scene/moves',
    '/scene',
  ])
  expect(client.status()).toMatchObject({phase: 'ready', revision: 5})
})

test('poll checks the ETag and only fetches the scene on changes', async () => {
  jest.useFakeTimers()
  const {client, request, apply} = setup(1000)
  const head = (etag: string) => ({
    ...response(200),
    headers: new Headers({ETag: etag}),
  })
  try {
    request
      .mockResolvedValueOnce(head('"3"'))
      .mockResolvedValueOnce(head('"7"'))
      .mockResolvedValueOnce(snapshot(7))
    for (let i = 0; i < 2; i++) {
      jest.advanceTimersByTime(1000)
      for (let tick = 0; tick < 6; tick++) await Promise.resolve()
    }
    expect(request.mock.calls.map(([, init]) => init.method ?? 'GET')).toEqual([
      'HEAD',
      'HEAD',
      'GET',
    ])
    expect(apply.mock.calls).toEqual([[remote]])
  } finally {
    client.close()
    jest.useRealTimers()
  }
})
