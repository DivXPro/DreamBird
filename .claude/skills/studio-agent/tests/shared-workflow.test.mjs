import assert from 'node:assert/strict'
import {execFile, execFileSync, fork} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

const hostArgs = ['--conditions=import', '--import', 'tsx']

test('the shared Skill workflow completes against the loopback authority', () => {
  const cwd = fileURLToPath(
    new URL('../../../../examples/playground/', import.meta.url),
  )
  const output = execFileSync(
    process.execPath,
    [...hostArgs, 'devEnv/skillWorkflow.ts'],
    {
      cwd,
      encoding: 'utf8',
      timeout: 30000,
    },
  )
  const result = JSON.parse(output)
  assert.equal(result.ok, true)
  assert.equal(result.revision, 8)
  assert.deepEqual(result.operations, ['meshEdit', 'fk', 'move_strip'])
  assert.deepEqual(
    result.conflicts.map(({code}) => code),
    ['LOCKED', 'CONFLICT', 'BOUNDARY'],
  )
  for (const conflict of result.conflicts)
    assert.equal(typeof conflict.message, 'string')
  const [locked, stale] = result.conflicts
  assert.equal(locked.nextAction, 'inspect')
  assert.equal(locked.details.revision, 0)
  assert.equal(stale.nextAction, 'observe')
  assert.equal(stale.details.revision, 2)
})

test('the documented Skill terminates with its original request ID when receipt checks fail', async () => {
  const cwd = fileURLToPath(
    new URL('../../../../examples/playground/', import.meta.url),
  )
  const skill = await readFile(
    new URL('../references/collaboration.md', import.meta.url),
    'utf8',
  )
  const source = /\x60\x60\x60js\n([\s\S]*?)\n\x60\x60\x60/.exec(skill)[1]
  const host = fork('devEnv/skillWorkflow.ts', ['boxes'], {
    cwd,
    execArgv: hostArgs,
  })
  const [endpoint] = await Promise.race([
    once(host, 'message'),
    once(host, 'exit').then(([code]) => {
      throw new Error('Collaboration host exited before startup: ' + code)
    }),
  ])
  let requestId
  let revision
  const lookups = []
  let commits = 0
  let leaves = 0
  const proxy = createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405).end()
      return
    }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const {request} = JSON.parse(body)
    if (request.kind === 'receipt') {
      lookups.push(request.requestId)
      res.writeHead(503).end()
      return
    }
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: req.headers,
      body,
    })
    const result = await upstream.text()
    if (request.kind === 'commit') {
      commits++
      requestId = request.requestId
      revision = JSON.parse(result).receipt.revision
      res.destroy()
      return
    }
    if (request.kind === 'leave') leaves++
    res
      .writeHead(upstream.status, {'content-type': 'application/json'})
      .end(result)
  })
  try {
    proxy.listen(0, '127.0.0.1')
    await once(proxy, 'listening')
    const {stderr} = await new Promise((resolve, reject) => {
      execFile(
        process.execPath,
        ['--input-type=module', '--eval', source],
        {
          cwd,
          timeout: 6000,
          env: {
            ...process.env,
            DREAMBIRD_SCENE_URL:
              'http://127.0.0.1:' + proxy.address().port + '/collaboration',
            DREAMBIRD_SCENE_TOKEN: 'alice',
            DREAMBIRD_SCENE_CLIENT_ID: randomUUID(),
          },
        },
        (error, stdout, stderr) =>
          error?.code === 1
            ? resolve({stderr})
            : reject(error ?? new Error(stdout)),
      )
    })
    assert.equal(commits, 1)
    assert.equal(leaves, 1)
    assert.equal(revision, 1)
    assert.deepEqual(lookups, [requestId, requestId, requestId])
    const failure = JSON.parse(stderr)
    assert.equal(failure.code, 'UNKNOWN')
    assert.equal(failure.details.requestId, requestId)
    assert.equal(failure.nextAction, 'checkReceipt')
    assert.match(failure.message, /authority may have committed/)
  } finally {
    proxy.close()
    const exited = once(host, 'exit')
    host.disconnect()
    await exited
  }
})
